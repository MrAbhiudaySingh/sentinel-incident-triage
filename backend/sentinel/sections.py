"""Builders for the sections of an incident report. Pure functions of the correlation and the chosen cause."""

from typing import Literal

from .correlation import FAILING_LEVELS, NO_COMPETITOR_MARGIN, Candidate, Relation
from .evidence import first_record
from .logs.pipeline import Group
from .logs.signatures import SYMPTOM, match_failure
from .schemas import (
    AffectedService,
    Anomaly,
    Category,
    Confidence,
    Hypothesis,
    LogLevel,
    Role,
    RootCause,
    Severity,
    TimelineEntry,
)

CHAIN_LINKS = 7
TIMELINE_ENTRIES = 100
ANOMALIES = 200
ANOMALY_RECORDS = 20
STACK_CHARS = 4_000
MAX_CONFIDENCE = 0.95  # inferred from log text, so never presented as certain
HIGH_CONFIDENCE = 0.7
MEDIUM_CONFIDENCE = 0.45
_ANOMALY_ORDER = {Category.CRITICAL: 0, Category.ERROR: 1, Category.WARNING: 2, Category.RELATED: 3}


def _causal_chain(origin: Candidate, relations: list[Relation]) -> list[str]:
    """Walk outward from the origin, breadth first, so each link follows the one that explains it."""
    chain = [f"{origin.failure.label} in {origin.group.service}"]
    reached, frontier = {origin.group.service}, [origin.group.service]
    while frontier and len(chain) < CHAIN_LINKS:
        target = frontier.pop(0)
        for relation in relations:
            if relation.target == target and relation.source not in reached:
                reached.add(relation.source)
                frontier.append(relation.source)
                chain.append(f"{relation.source} reports failures involving {target}")
    return chain


def root_cause(chosen: Candidate, evidence_ids: list[str], relations: list[Relation], downstream: set[str],
               explanation: str | None, source: Literal["rules", "model"]) -> RootCause:
    service, label = chosen.group.service, chosen.failure.label
    first = first_record(chosen.group)
    facts = [f"{service} logged \"{first.message[:200]}\" first at "
             f"{first.timestamp or 'an unknown time'} ({first.record_id}).",
             f"The same signature occurred {chosen.group.count} time(s)."]
    inferences = [f"{label} in {service} is the initiating failure."]
    affected = ", ".join(sorted(downstream))
    if downstream:
        facts.append(f"Failing services that reference it directly or indirectly: {affected}.")
        inferences.append("Errors in the referencing services are downstream symptoms of it.")
    by_rules = f"{service} shows direct evidence of {label.lower()}. " + (
        f"{affected} reported failures that trace back to it."
        if downstream else "No other failing service was seen referencing it.")
    return RootCause(category=chosen.failure.key, service=service, statement=f"{label} in {service}",
                     explanation=explanation or by_rules, explanation_source=source, observed_facts=facts,
                     inferences=inferences, causal_chain=_causal_chain(chosen, relations), evidence_ids=evidence_ids)


def alternatives(candidates: list[Candidate], candidate_evidence: list[list[str]], chosen: Candidate | None,
                 downstream: set[str]) -> list[Hypothesis]:
    result = []
    for candidate, evidence_ids in zip(candidates, candidate_evidence, strict=True):
        if candidate is chosen:
            continue
        if chosen is None:
            why = "evidence does not separate this from the other explanations"
        elif candidate.group.service in downstream:
            why = f"it is downstream of {chosen.group.service}"
        else:
            why = f"scores {chosen.score - candidate.score:.2f} points lower on the same evidence rules"
        result.append(Hypothesis(statement=f"{candidate.failure.label} in {candidate.group.service}",
                                 service=candidate.group.service, category=candidate.failure.key,
                                 score=candidate.score, evidence_ids=evidence_ids, why_less_likely=why))
    return result


def affected_services(signal: list[Group], relations: list[Relation], origin: str | None) -> list[AffectedService]:
    """Every service with a signal, those with the most error events first."""
    errors: dict[str, int] = {}
    for group in signal:
        errors[group.service] = errors.get(group.service, 0) + (group.count if group.level in FAILING_LEVELS else 0)

    def impact(name: str, count: int) -> Literal["origin", "degraded", "observed"]:
        if name == origin:
            return "origin"
        return "degraded" if count else "observed"

    return [AffectedService(name=name, error_events=count, impact=impact(name, count),
                            depends_on=sorted({r.target for r in relations if r.source == name}))
            for name, count in sorted(errors.items(), key=lambda kv: (-kv[1], kv[0]))]


def _role(group: Group, chosen: Candidate | None, downstream: set[str]) -> Role:
    if chosen is None:
        return Role.RELATED
    if group is chosen.group:
        return Role.INITIATING
    if group.category == Category.RELATED or (group.first_seen or "") < (chosen.group.first_seen or ""):
        return Role.RELATED
    # an unrelated warning on a downstream service is not automatically a symptom
    fails = group.level in FAILING_LEVELS or SYMPTOM.search(group.text) or match_failure(group.text)
    reached = group.service in downstream or group.service == chosen.group.service
    return Role.SYMPTOM if fails and reached else Role.RELATED


def timeline(involved: list[Group], chosen: Candidate | None,
             downstream: set[str]) -> tuple[list[TimelineEntry], list[str]]:
    """Event groups in time order, and a limitation if some had to be left out."""
    entries = [TimelineEntry(timestamp=g.first_seen, service=g.service, level=g.level, title=g.sample.message[:200],
                             role=_role(g, chosen, downstream), group_id=g.group_id, occurrences=g.count,
                             record_ids=[first_record(g).record_id])
               for g in sorted(involved, key=lambda g: (g.first_seen or "~", g.group_id))]
    if len(entries) <= TIMELINE_ENTRIES:
        return entries, []
    note = f"Timeline shows {TIMELINE_ENTRIES} of {len(entries)} event groups."
    # the initiating event is never the one that gets cut
    kept = sorted(entries, key=lambda t: t.role != Role.INITIATING)[:TIMELINE_ENTRIES]
    return sorted(kept, key=lambda t: (t.timestamp or "~", t.group_id)), [note]


def anomalies(involved: list[Group]) -> list[Anomaly]:
    ordered = sorted(involved, key=lambda g: (_ANOMALY_ORDER[g.category], g.first_seen or "~", g.group_id))
    return [Anomaly(group_id=g.group_id, service=g.service, level=g.level, category=g.category, signature=g.signature,
                    sample_message=g.sample.message[:500], occurrences=g.count, first_seen=g.first_seen,
                    last_seen=g.last_seen, record_ids=[r.record_id for r in g.records[:ANOMALY_RECORDS]],
                    stack_trace=g.sample.stack[:STACK_CHARS] if g.sample.stack else None)
            for g in ordered[:ANOMALIES]]


def level_of(score: float) -> Literal["low", "medium", "high"]:
    return "high" if score >= HIGH_CONFIDENCE else "medium" if score >= MEDIUM_CONFIDENCE else "low"


def confidence(chosen: Candidate | None, margin: float, competing: bool, downstream: set[str],
               has_steps: bool) -> Confidence:
    """A fixed formula, never a model's opinion of itself.

    Up to 0.55 for how far the cause scores above the bare threshold, 0.2 for its lead over the next
    hypothesis, 0.15 if other services trace back to it and 0.1 if a runbook covers it.
    """
    if chosen is None:
        return Confidence(score=0.0, level="none", factors=["no hypothesis met the evidence bar"])
    strength = min(max((chosen.score - 3) / 4, 0), 1)
    lead = min(max(margin, 0) / 2, 1)
    score = min(MAX_CONFIDENCE, round(0.55 * strength + 0.2 * lead + (0.15 if downstream else 0)
                                      + (0.1 if has_steps else 0), 2))
    comparison = f"margin over next hypothesis {min(margin, NO_COMPETITOR_MARGIN):.2f}" \
        if competing else "no competing hypothesis"
    return Confidence(score=score, level=level_of(score), factors=[*chosen.factors, comparison])


def severity(signal: list[Group], failing_services: int) -> Severity:
    critical = any(g.level == LogLevel.CRITICAL for g in signal)
    errors = any(g.level == LogLevel.ERROR for g in signal)
    if critical and failing_services >= 3:
        return Severity.CRITICAL
    if critical or (errors and failing_services >= 2):
        return Severity.HIGH
    return Severity.MEDIUM if errors else Severity.LOW


def headline(root: RootCause | None, signal: list[Group], services: list[str]) -> tuple[str, str]:
    """Title and one-sentence summary."""
    if root:
        return root.statement, (f"{root.statement}. {len(services)} service(s) logged failures across "
                                f"{len(signal)} distinct event group(s).")
    if signal:
        return (f"Unexplained failures in {', '.join(services[:3])}",
                f"Failures were found in {', '.join(services[:5])}, but the evidence does not support one cause.")
    return "No incident signals found", "No warnings, errors or critical events were found in the supplied logs."
