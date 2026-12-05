"""Turn logs and runbooks into a verified incident report.

The order is fixed: group, correlate, collect evidence, find runbook steps, optionally consult a model,
assemble the report, verify it against the sources. Each stage lives in its own module.
"""

import hashlib
import time
from dataclasses import dataclass
from functools import partial
from typing import TypedDict

from . import sections
from .ai.providers import Provider
from .ai.router import AiPolicy
from .correlation import Correlation, Ranking, correlate, downstream_of, rank
from .evidence import EvidenceLedger, first_record
from .logs.parser import Record
from .logs.pipeline import Group, group_records, noise_statistics
from .model_pass import Case, Decision, ModelCall, consult
from .remediation import checklist, find_steps
from .retrieval.index import CacheLoad, CacheSave, Embedder, Index
from .retrieval.markdown import Document, chunk_document
from .schemas import (SCHEMA_VERSION, IncidentReport, ReportStatus, Verification, VerificationResults)
from .verification import verify

MAX_HYPOTHESES = 4  # compared in the report and offered to a model
EVIDENCE_PER_HYPOTHESIS = 6
CHANGE_EVENTS = 3


class Metrics(TypedDict):
    duration_ms: int
    records: int
    documents: int
    chunks: int
    chunks_embedded: int
    embedder: str
    model_calls: list[ModelCall]


class RelationRow(TypedDict):
    source: str
    target: str
    kind: str
    record_ids: list[str]


@dataclass
class Result:
    report: IncidentReport
    records: list[Record]
    groups: list[Group]
    relations: list[RelationRow]
    metrics: Metrics


def _incident_id(records: list[Record], documents: list[Document]) -> str:
    """Derived from the inputs only, so the same evidence always gets the same id."""
    digest = hashlib.sha256()
    for record in records:
        digest.update(f"{record.record_id}\x00{record.raw}\x00".encode())
    for sha in sorted(d.sha256 for d in documents):
        digest.update(sha.encode())
    return "inc_" + digest.hexdigest()[:16]


def _collect_evidence(correlation: Correlation, ranking: Ranking, records: dict[str, Record],
                      ledger: EvidenceLedger) -> list[list[str]]:
    """Evidence ids for each of the leading hypotheses, in the same order."""
    collected = []
    for candidate in correlation.candidates[:MAX_HYPOTHESES]:
        first = first_record(candidate.group)
        ids = [ledger.log(first, f"first occurrence of {candidate.failure.label.lower()}")]
        if candidate.group.sample.record_id != first.record_id:
            ids.append(ledger.log(candidate.group.sample, "occurrence with stack trace"))
        for relation in correlation.relations:
            if relation.target == candidate.group.service and len(ids) < EVIDENCE_PER_HYPOTHESIS:
                note = f"{relation.source} points at {relation.target}"
                ids.append(ledger.log(records[relation.record_ids[0]], note))
        collected.append(ids)
    if ranking.top:
        for change in correlation.changes[:CHANGE_EVENTS]:
            if change.service == ranking.top.group.service:
                collected[0].append(ledger.log(first_record(change), "change event on the origin service"))
    return collected


def _limitations(correlation: Correlation, ranking: Ranking, decision: Decision, has_steps: bool,
                 records: list[Record], has_documents: bool) -> list[str]:
    """What the report cannot claim, from the outcome first to the standing caveats."""
    notes = []
    if decision.chosen:
        if not has_steps:
            notes.append("No runbook in the selected collections covers this failure; "
                         "no remediation steps are offered.")
    else:
        if ranking.contradiction:
            notes.append("Two unrelated failures explain the evidence about equally well.")
        elif not correlation.candidates:
            notes.append("No log message directly evidences a known failure type; "
                         "only symptoms or unrecognised errors were found.")
        notes.append("Missing evidence: logs from the suspected origin service covering the minutes "
                     "before the first error, and recent change records.")
    notes += [f"Missing evidence (model): {item}" for item in decision.missing]
    if untimed := sum(r.timestamp is None for r in records):
        notes.append(f"{untimed} record(s) have no parseable timestamp.")
    if not has_documents:
        notes.append("No runbooks were selected.")
    notes.append("Timestamps without a zone are read as UTC. Service links are inferred from log text "
                 "and shared trace ids, not from a service map.")
    return notes


def investigate(records: list[Record], documents: list[Document], embedder: Embedder,
                policy: AiPolicy | None = None, local: Provider | None = None, cloud: Provider | None = None,
                cache_load: CacheLoad | None = None, cache_save: CacheSave | None = None) -> Result:
    started = time.perf_counter()
    policy = policy or AiPolicy(use_local_model=False)
    groups = group_records(records)
    correlation = correlate(groups)
    ranking = rank(correlation)
    sources = {d.document_id: d for d in documents}
    by_record = {r.record_id: r for r in records}
    index = Index([c for d in documents for c in chunk_document(d)], embedder, cache_load, cache_save)

    ledger = EvidenceLedger()
    candidate_evidence = _collect_evidence(correlation, ranking, by_record, ledger)
    candidates = correlation.candidates[:MAX_HYPOTHESES]
    search = partial(find_steps, index=index, documents=sources)
    steps, excluded = search(ranking.top) if ranking.top else ([], [])
    decision = Decision(chosen=None if ranking.contradiction else ranking.top, steps=steps, limitations=excluded)
    if candidates and (local or cloud):
        case = Case(candidates, candidate_evidence, ledger.items, ranking.margin,
                    len({g.service for g in correlation.signal}), search)
        consult(case, decision, ranking.top, policy, local, cloud)
    chosen = decision.chosen

    items = checklist(decision.steps if chosen else [], decision.priority)
    citations = [i.citation.model_copy(deep=True) for i in items]
    root, downstream = None, set()
    if chosen:
        evidence_ids = list(candidate_evidence[candidates.index(chosen)])
        if citations:
            evidence_ids.append(ledger.runbook(citations[0]))
        downstream = downstream_of(chosen.group.service, correlation.relations)
        root = sections.root_cause(chosen, evidence_ids, correlation.relations, downstream,
                                   decision.explanation, decision.source)

    affected = sections.affected_services(correlation.signal, correlation.relations,
                                          chosen.group.service if chosen else None)
    involved = correlation.signal + [g for g in correlation.changes if g not in correlation.signal]
    timeline, truncated = sections.timeline(involved, chosen, downstream)
    services = [a.name for a in affected if a.error_events] or [a.name for a in affected]
    title, summary = sections.headline(root, correlation.signal, services)

    report = IncidentReport(
        schema_version=SCHEMA_VERSION, incident_id=_incident_id(records, documents), incident_title=title,
        summary=summary, severity=sections.severity(correlation.signal, len(services)),
        status=ReportStatus.ROOT_CAUSE_IDENTIFIED if root else ReportStatus.INCONCLUSIVE,
        affected_services=affected, timeline=timeline, detected_anomalies=sections.anomalies(involved),
        probable_root_cause=root,
        confidence=sections.confidence(chosen, ranking.margin, len(correlation.candidates) > 1, downstream,
                                       bool(items)),
        supporting_evidence=ledger.items,
        alternative_hypotheses=sections.alternatives(candidates, candidate_evidence, chosen, downstream),
        remediation_checklist=items, citations=citations,
        verification_results=VerificationResults(status=Verification.UNVERIFIED, checks=[]),
        investigation_limitations=decision.limitations + truncated
        + _limitations(correlation, ranking, decision, bool(items), records, bool(documents)),
        noise_statistics=noise_statistics(groups), analysis=decision.analysis)
    report = verify(report, sources, by_record)
    metrics: Metrics = {"duration_ms": int((time.perf_counter() - started) * 1000), "records": len(records),
                        "documents": len(documents), "chunks": len(index.chunks), "chunks_embedded": index.embedded,
                        "embedder": embedder.name, "model_calls": decision.calls}
    relations: list[RelationRow] = [{"source": r.source, "target": r.target, "kind": r.kind,
                                     "record_ids": r.record_ids} for r in correlation.relations]
    return Result(report, records, groups, relations, metrics)
