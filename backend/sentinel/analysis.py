"""Turn logs and runbooks into a verified incident report."""

import hashlib
import time
from dataclasses import dataclass, field

from .ai.providers import Provider, ProviderError
from .ai.reasoning import ask, build_prompt, validate
from .ai.router import AiPolicy, Complexity, route
from .correlation import MIN_SCORE, Candidate, Correlation, correlate, downstream_of
from .logs.parser import Record
from .logs.pipeline import Group, group_records, noise_statistics
from .logs.signatures import SYMPTOM, match_failure
from .retrieval.index import CacheLoad, CacheSave, Embedder, Index
from .retrieval.markdown import Document, chunk_document
from .retrieval.steps import Step, extract_steps, select_documents
from .schemas import (SCHEMA_VERSION, AffectedService, Analysis, Anomaly, Category, Citation, Confidence, Evidence,
                      Hypothesis, IncidentReport, ItemStatus, LogLevel, Phase, RemediationItem, ReportStatus, Role,
                      RootCause, Severity, TimelineEntry, Verification, VerificationResults)
from .verification import verify

CONTRADICTION_MARGIN = 0.25
_PHASE_ORDER = {Phase.DIAGNOSE: 0, Phase.REMEDIATE: 1, Phase.VERIFY: 2}


@dataclass
class Result:
    report: IncidentReport
    records: list[Record]
    groups: list[Group]
    relations: list[dict]
    metrics: dict = field(default_factory=dict)


class _Evidence:
    def __init__(self):
        self.items: list[Evidence] = []
        self._by_record: dict[str, str] = {}

    def log(self, record: Record, note: str) -> str:
        if record.record_id not in self._by_record:
            evidence_id = f"ev_{len(self.items) + 1:02d}"
            excerpt = record.raw.split("\n")[0][:500]
            self.items.append(Evidence(evidence_id=evidence_id, kind="log", record_id=record.record_id,
                                       citation_id=None, excerpt=excerpt, note=note))
            self._by_record[record.record_id] = evidence_id
        return self._by_record[record.record_id]

    def runbook(self, citation: Citation) -> str:
        evidence_id = f"ev_{len(self.items) + 1:02d}"
        self.items.append(Evidence(evidence_id=evidence_id, kind="runbook", record_id=None,
                                   citation_id=citation.citation_id, excerpt=citation.passage[:500],
                                   note=f"runbook guidance in {citation.source_path}"))
        return evidence_id


def _first_record(group: Group) -> Record:
    return min(group.records, key=lambda r: (r.timestamp or "~", r.record_id))


def _citation(step: Step) -> Citation:
    return Citation(citation_id=step.step_id.replace("step_", "cit_"), document_id=step.document.document_id,
                    source_path=step.document.path, section=step.section, passage=step.passage,
                    line_start=step.line_start, line_end=step.line_end, content_sha256=step.document.sha256,
                    verification_status=ItemStatus.REJECTED, failure_reason="not yet verified")


def _remediation(candidate: Candidate, index: Index, documents: dict[str, Document]) \
        -> tuple[list[Step], list[str]]:
    query = " ".join([candidate.failure.label, *candidate.failure.topics, candidate.group.service,
                      candidate.group.text[:600]])
    ranked = select_documents(candidate.failure, index.search(query, limit=40), documents)
    steps, rejected = [], []
    for rank, (document_id, _) in enumerate(ranked):
        found, excluded = extract_steps(documents[document_id])
        steps += [(rank, s) for s in found]
        rejected += excluded
    steps.sort(key=lambda pair: (_PHASE_ORDER[pair[1].phase], pair[0], pair[1].line_start))
    return [s for _, s in steps][:30], rejected


def _severity(signal: list[Group], services: int) -> Severity:
    critical = any(g.level == LogLevel.CRITICAL for g in signal)
    errors = any(g.level == LogLevel.ERROR for g in signal)
    if critical and services >= 3:
        return Severity.CRITICAL
    if critical or (errors and services >= 2):
        return Severity.HIGH
    return Severity.MEDIUM if errors else Severity.LOW


def _incident_id(records: list[Record], documents: list[Document]) -> str:
    digest = hashlib.sha256()
    for record in records:
        digest.update(f"{record.record_id}\x00{record.raw}\x00".encode())
    for sha in sorted(d.sha256 for d in documents):
        digest.update(sha.encode())
    return "inc_" + digest.hexdigest()[:16]


def investigate(records: list[Record], documents: list[Document], embedder: Embedder,
                policy: AiPolicy | None = None, local: Provider | None = None, cloud: Provider | None = None,
                cache_load: CacheLoad | None = None, cache_save: CacheSave | None = None) -> Result:
    started = time.perf_counter()
    policy = policy or AiPolicy(use_local_model=False)
    groups = group_records(records)
    correlation: Correlation = correlate(groups)
    by_id = {d.document_id: d for d in documents}
    index = Index([c for d in documents for c in chunk_document(d)], embedder, cache_load, cache_save)

    candidates = correlation.candidates
    viable = [c for c in candidates if c.score >= MIN_SCORE]
    top = viable[0] if viable else None
    margin = round(top.score - candidates[1].score, 2) if top and len(candidates) > 1 else (9.0 if top else 0.0)
    contradiction = False
    if top and len(viable) > 1:
        other = viable[1]
        linked = other.group.service == top.group.service or \
            other.group.service in downstream_of(top.group.service, correlation.relations) or \
            top.group.service in downstream_of(other.group.service, correlation.relations)
        contradiction = not linked and margin < CONTRADICTION_MARGIN

    limitations: list[str] = []
    evidence = _Evidence()
    candidate_evidence: list[list[str]] = []
    for candidate in candidates[:4]:
        ids = [evidence.log(_first_record(candidate.group), f"first occurrence of {candidate.failure.label.lower()}")]
        if candidate.group.sample.record_id != _first_record(candidate.group).record_id:
            ids.append(evidence.log(candidate.group.sample, "occurrence with stack trace"))
        for relation in correlation.relations:
            if relation.target == candidate.group.service and len(ids) < 6:
                record = next(r for r in records if r.record_id == relation.record_ids[0])
                ids.append(evidence.log(record, f"{relation.source} points at {relation.target}"))
        candidate_evidence.append(ids)
    if top:
        for change in correlation.changes[:3]:
            if change.service == top.group.service:
                candidate_evidence[0].append(evidence.log(_first_record(change), "change event on the origin service"))

    steps: list[Step] = []
    if top:
        steps, rejected = _remediation(top, index, by_id)
        limitations += rejected

    # optional model pass: may re-select among candidates and explain, never invent
    analysis = Analysis(provider="rules", model=None, routing_reason="deterministic rules engine")
    chosen = None if contradiction else top
    explanation, source, priority, missing, usage = None, "rules", [], [], []
    if candidates and (local or cloud):
        hypotheses = [{"id": f"hyp_{i + 1}", "service": c.group.service, "type": c.failure.label,
                       "evidence_ids": candidate_evidence[i], "score_factors": c.factors}
                      for i, c in enumerate(candidates[:4])]
        prompt = build_prompt(
            hypotheses,
            [{"id": e.evidence_id, "text": e.excerpt, "note": e.note} for e in evidence.items],
            [{"id": s.step_id, "text": s.description} for s in steps])
        services = len({g.service for g in correlation.signal})
        plan = route(policy, Complexity(services, margin, len(prompt)), local, cloud)
        failures = []
        for provider, reason in plan:
            try:
                completion, redactions = ask(provider, prompt)
                usage.append({"provider": provider.name, "model": provider.model, "ok": True,
                              "input_tokens": completion.input_tokens, "output_tokens": completion.output_tokens,
                              "latency_ms": completion.latency_ms, "redactions": sum(redactions.values())})
                draft = validate(completion.data, {h["id"] for h in hypotheses},
                                 {e.evidence_id for e in evidence.items}, {s.step_id for s in steps})
            except ProviderError as error:
                usage.append({"provider": provider.name, "model": provider.model, "ok": False, "error": error.kind})
                failures.append(f"{provider.name} output was not used ({error})")
                continue
            analysis = Analysis(provider=provider.name, model=provider.model, routing_reason=reason)
            missing, priority = draft.missing_evidence, draft.priority_step_ids
            if draft.selected_hypothesis_id == "inconclusive":
                chosen = None
                limitations.append("The model judged the evidence insufficient.")
            else:
                position = int(draft.selected_hypothesis_id.split("_")[1]) - 1
                picked = candidates[position]
                # the model cannot promote a hypothesis the rules consider unsupported
                if picked.score >= MIN_SCORE:
                    if picked is not top:
                        steps, rejected = _remediation(picked, index, by_id)
                        limitations.append("The model preferred a different hypothesis than the rules ranking.")
                    chosen, explanation, source = picked, draft.explanation, "model"
                else:
                    limitations.append("The model chose a hypothesis below the evidence threshold; it was ignored.")
            break
        limitations += failures
        if not plan:
            analysis.routing_reason = "no model available or permitted; deterministic rules engine used"

    if chosen is None:
        steps = []
    steps.sort(key=lambda s: (_PHASE_ORDER[s.phase], priority.index(s.step_id) if s.step_id in priority else 999))
    items = [RemediationItem(step_id=s.step_id, order=n, phase=s.phase, description=s.description,
                             commands=list(s.commands), risk="destructive" if s.destructive else "review",
                             requires_human_review=True, citation=_citation(s))
             for n, s in enumerate(steps, 1)]
    citations = [i.citation.model_copy(deep=True) for i in items]

    root = None
    alternatives: list[Hypothesis] = []
    downstream: set[str] = set()
    if chosen:
        position = candidates.index(chosen)
        ids = list(candidate_evidence[position])
        if citations:
            ids.append(evidence.runbook(citations[0]))
        downstream = downstream_of(chosen.group.service, correlation.relations)
        first = _first_record(chosen.group)
        facts = [f"{chosen.group.service} logged \"{first.message[:200]}\" first at "
                 f"{first.timestamp or 'an unknown time'} ({first.record_id}).",
                 f"The same signature occurred {chosen.group.count} time(s)."]
        if downstream:
            facts.append(f"Failing services that reference it directly or indirectly: {', '.join(sorted(downstream))}.")
        inferences = [f"{chosen.failure.label} in {chosen.group.service} is the initiating failure."]
        if downstream:
            inferences.append("Errors in the referencing services are downstream symptoms of it.")
        chain = [f"{chosen.failure.label} in {chosen.group.service}"]
        # walk outward from the origin so each link follows the one that explains it
        reached, frontier = {chosen.group.service}, [chosen.group.service]
        while frontier and len(chain) < 7:
            target = frontier.pop(0)
            for relation in correlation.relations:
                if relation.target == target and relation.source not in reached:
                    reached.add(relation.source)
                    frontier.append(relation.source)
                    chain.append(f"{relation.source} reports failures involving {target}")
        root = RootCause(
            category=chosen.failure.key, service=chosen.group.service,
            statement=f"{chosen.failure.label} in {chosen.group.service}",
            explanation=explanation or (
                f"{chosen.group.service} shows direct evidence of {chosen.failure.label.lower()}. "
                + (f"{', '.join(sorted(downstream))} reported failures that trace back to it."
                   if downstream else "No other failing service was seen referencing it.")),
            explanation_source=source, observed_facts=facts, inferences=inferences, causal_chain=chain,
            evidence_ids=ids)

    for position, candidate in enumerate(candidates[:4]):
        if candidate is chosen:
            continue
        if chosen is None:
            why = "evidence does not separate this from the other explanations"
        elif candidate.group.service in downstream:
            why = f"it is downstream of {chosen.group.service}"
        else:
            why = f"scores {chosen.score - candidate.score:.2f} points lower on the same evidence rules"
        alternatives.append(Hypothesis(
            statement=f"{candidate.failure.label} in {candidate.group.service}", service=candidate.group.service,
            category=candidate.failure.key, score=candidate.score, evidence_ids=candidate_evidence[position],
            why_less_likely=why))

    error_events: dict[str, int] = {}
    for group in correlation.signal:
        error_events[group.service] = error_events.get(group.service, 0) + \
            (group.count if group.level in (LogLevel.ERROR, LogLevel.CRITICAL) else 0)
    affected = [AffectedService(
        name=name, error_events=count,
        impact="origin" if chosen and name == chosen.group.service else "degraded" if count else "observed",
        depends_on=sorted({r.target for r in correlation.relations if r.source == name}))
        for name, count in sorted(error_events.items(), key=lambda kv: (-kv[1], kv[0]))]

    def role(group: Group) -> Role:
        if chosen and group is chosen.group:
            return Role.INITIATING
        if chosen and group.category != Category.RELATED \
                and (group.first_seen or "") >= (chosen.group.first_seen or ""):
            # an unrelated warning on a downstream service is not automatically a symptom
            fails = group.level in (LogLevel.ERROR, LogLevel.CRITICAL) or SYMPTOM.search(group.text) \
                or match_failure(group.text)
            if fails and (group.service in downstream or group.service == chosen.group.service):
                return Role.SYMPTOM
        return Role.RELATED

    involved = correlation.signal + [g for g in correlation.changes if g not in correlation.signal]
    involved.sort(key=lambda g: (g.first_seen or "~", g.group_id))
    timeline = [TimelineEntry(
        timestamp=g.first_seen, service=g.service, level=g.level, title=g.sample.message[:200], role=role(g),
        group_id=g.group_id, occurrences=g.count, record_ids=[_first_record(g).record_id]) for g in involved]
    if len(timeline) > 100:
        limitations.append(f"Timeline shows 100 of {len(timeline)} event groups.")
        timeline = ([t for t in timeline if t.role == Role.INITIATING] +
                    [t for t in timeline if t.role != Role.INITIATING])[:100]
        timeline.sort(key=lambda t: (t.timestamp or "~", t.group_id))

    rank = {Category.CRITICAL: 0, Category.ERROR: 1, Category.WARNING: 2, Category.RELATED: 3}
    anomalies = [Anomaly(
        group_id=g.group_id, service=g.service, level=g.level, category=g.category, signature=g.signature,
        sample_message=g.sample.message[:500], occurrences=g.count, first_seen=g.first_seen, last_seen=g.last_seen,
        record_ids=[r.record_id for r in g.records[:20]],
        stack_trace=g.sample.stack[:4000] if g.sample.stack else None)
        for g in sorted(involved, key=lambda g: (rank[g.category], g.first_seen or "~", g.group_id))[:200]]

    if chosen:
        score = min(0.95, round(
            0.55 * min(max((chosen.score - 3) / 4, 0), 1) + 0.2 * min(max(margin, 0) / 2, 1)
            + (0.15 if downstream else 0) + (0.1 if items else 0), 2))
        confidence = Confidence(score=score, level="high" if score >= 0.7 else "medium" if score >= 0.45 else "low",
                                factors=[*chosen.factors, f"margin over next hypothesis {min(margin, 9.0):.2f}"
                                         if len(candidates) > 1 else "no competing hypothesis"])
        if not items:
            limitations.append("No runbook in the selected collections covers this failure; "
                               "no remediation steps are offered.")
    else:
        confidence = Confidence(score=0.0, level="none", factors=["no hypothesis met the evidence bar"])
        if contradiction:
            limitations.append("Two unrelated failures explain the evidence about equally well.")
        elif not candidates:
            limitations.append("No log message directly evidences a known failure type; "
                               "only symptoms or unrecognised errors were found.")
        limitations.append("Missing evidence: logs from the suspected origin service covering the minutes "
                           "before the first error, and recent change records.")
    limitations += [f"Missing evidence (model): {m}" for m in missing]
    if untimed := sum(r.timestamp is None for r in records):
        limitations.append(f"{untimed} record(s) have no parseable timestamp.")
    if not documents:
        limitations.append("No runbooks were selected.")
    limitations.append("Timestamps without a zone are read as UTC. Service links are inferred from log text "
                       "and shared trace ids, not from a service map.")

    services = [a.name for a in affected if a.error_events] or [a.name for a in affected]
    if root:
        title = root.statement
        summary = (f"{root.statement}. {len(services)} service(s) logged failures across "
                   f"{len(correlation.signal)} distinct event group(s).")
    elif correlation.signal:
        title = f"Unexplained failures in {', '.join(services[:3])}"
        summary = f"Failures were found in {', '.join(services[:5])}, but the evidence does not support one cause."
    else:
        title = "No incident signals found"
        summary = "No warnings, errors or critical events were found in the supplied logs."

    report = IncidentReport(
        schema_version=SCHEMA_VERSION, incident_id=_incident_id(records, documents), incident_title=title,
        summary=summary, severity=_severity(correlation.signal, len(services)),
        status=ReportStatus.ROOT_CAUSE_IDENTIFIED if root else ReportStatus.INCONCLUSIVE,
        affected_services=affected, timeline=timeline, detected_anomalies=anomalies, probable_root_cause=root,
        confidence=confidence, supporting_evidence=evidence.items, alternative_hypotheses=alternatives,
        remediation_checklist=items, citations=citations,
        verification_results=VerificationResults(status=Verification.UNVERIFIED, checks=[]),
        investigation_limitations=limitations, noise_statistics=noise_statistics(groups), analysis=analysis)
    report = verify(report, by_id, {r.record_id: r for r in records})
    metrics = {"duration_ms": int((time.perf_counter() - started) * 1000), "records": len(records),
               "documents": len(documents), "chunks": len(index.chunks), "chunks_embedded": index.embedded,
               "embedder": embedder.name, "model_calls": usage}
    relations = [{"source": r.source, "target": r.target, "kind": r.kind, "record_ids": r.record_ids}
                 for r in correlation.relations]
    return Result(report, records, groups, relations, metrics)
