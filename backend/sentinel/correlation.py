"""Correlate event groups across services and rank cause candidates.

Scoring is additive and every contribution is reported, so a ranking can be explained.
Being first in time is only one signal and can never create a candidate on its own.
"""

import re
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime

from .logs.parser import Record
from .logs.pipeline import Group
from .logs.signatures import CHANGE, SYMPTOM, Failure, match_failure
from .schemas import Category, LogLevel

MIN_SCORE = 4.0  # below this a hypothesis is not supported well enough to be reported as the cause
CONTRADICTION_MARGIN = 0.25  # unrelated causes scoring closer than this cannot be told apart
NO_COMPETITOR_MARGIN = 9.0  # the lead recorded when there is nothing to compare against
MAX_LINKED_SERVICES = 100
MAX_RELATION_RECORDS = 5  # example records kept per link
SIGNAL = {Category.CRITICAL, Category.ERROR, Category.WARNING}
FAILING_LEVELS = (LogLevel.ERROR, LogLevel.CRITICAL)
_SEVERITY = {LogLevel.CRITICAL: 1.0, LogLevel.ERROR: 0.7, LogLevel.WARNING: 0.35}

Link = tuple[str, str, str, str]  # source, target, kind, record id


@dataclass
class Relation:
    source: str  # the service observing the problem
    target: str  # the service it points at
    kind: str  # "mentions" or "shared_trace"
    record_ids: list[str] = field(default_factory=list)


@dataclass
class Candidate:
    group: Group
    failure: Failure
    score: float
    factors: list[str]
    dependents: list[str]


@dataclass
class Correlation:
    candidates: list[Candidate]
    relations: list[Relation]
    changes: list[Group]
    signal: list[Group]


@dataclass
class Ranking:
    top: Candidate | None  # the best hypothesis, if any is supported well enough
    margin: float  # how far it leads the next one
    contradiction: bool  # a second, unrelated cause explains the evidence about as well


def rank(correlation: Correlation) -> Ranking:
    viable = [c for c in correlation.candidates if c.score >= MIN_SCORE]
    if not viable:
        return Ranking(None, 0.0, False)
    top = viable[0]
    others = correlation.candidates[1:]
    margin = round(top.score - others[0].score, 2) if others else NO_COMPETITOR_MARGIN
    if len(viable) == 1:
        return Ranking(top, margin, False)
    here, there = top.group.service, viable[1].group.service
    linked = (here == there or there in downstream_of(here, correlation.relations)
              or here in downstream_of(there, correlation.relations))
    return Ranking(top, margin, not linked and margin < CONTRADICTION_MARGIN)


def _seconds(stamp: str | None) -> float | None:
    return datetime.fromisoformat(stamp).timestamp() if stamp else None


def _aliases(service: str) -> re.Pattern[str]:
    # "payments-db" also matches "payments db" and "payments_db"
    parts = [re.escape(p) for p in re.split(r"[-_.]", service) if p]
    return re.compile(r"(?<![\w-])" + r"[-_. ]".join(parts) + r"(?![\w])", re.I)


def find_relations(groups: list[Group]) -> list[Relation]:
    signal = [g for g in groups if g.category in SIGNAL]
    found: dict[tuple[str, str, str], Relation] = {}
    for source, target, kind, record_id in [*_mentions(signal), *_shared_traces(signal)]:
        relation = found.setdefault((source, target, kind), Relation(source, target, kind))
        if len(relation.record_ids) < MAX_RELATION_RECORDS:
            relation.record_ids.append(record_id)
    return sorted(found.values(), key=lambda r: (r.source, r.target, r.kind))


def _mentions(signal: list[Group]) -> Iterator[Link]:
    """A failing service whose messages name another service points at it."""
    # only the busiest services are linked, which bounds the cost of hostile inputs
    busiest = Counter(g.service for g in signal).most_common(MAX_LINKED_SERVICES)
    patterns = {service: _aliases(service) for service, _ in busiest if len(service) > 2}
    for group in signal:
        text = group.text
        for service, pattern in patterns.items():
            if service != group.service and pattern.search(text):
                yield group.service, service, "mentions", group.sample.record_id


def _shared_traces(signal: list[Group]) -> Iterator[Link]:
    """Within one request, services that failed later point at the one that failed first."""
    traces: defaultdict[str, list[Record]] = defaultdict(list)
    for group in signal:
        for record in group.records:
            if record.trace_id:
                traces[record.trace_id].append(record)
    for records in traces.values():
        records.sort(key=lambda r: (r.timestamp or "", r.record_id))
        for later in records[1:]:
            if later.service != records[0].service:
                yield later.service, records[0].service, "shared_trace", later.record_id


def correlate(groups: list[Group]) -> Correlation:
    signal = sorted((g for g in groups if g.category in SIGNAL), key=lambda g: (g.first_seen or "~", g.group_id))
    relations = find_relations(groups)
    changes = [g for g in groups if g.category == Category.RELATED or
               (g.category == Category.WARNING and CHANGE.search(g.text))]
    times = [t for g in signal if (t := _seconds(g.first_seen)) is not None]
    start, span = (min(times), max(times) - min(times)) if times else (0.0, 0.0)
    matched = [(group, failure) for group in signal if (failure := match_failure(group.text))]

    causes: defaultdict[str, set[str]] = defaultdict(set)
    for group, failure in matched:
        causes[group.service].add(failure.key)
    incident = _Incident(relations, causes, {g.service for g in signal if g.level in FAILING_LEVELS}, start, span)

    candidates = [_score(group, failure, incident) for group, failure in matched]
    candidates.sort(key=lambda c: (-c.score, c.group.first_seen or "~", c.group.group_id))
    # one candidate per (service, failure); the best-scoring group represents it
    unique: dict[tuple[str, str], Candidate] = {}
    for candidate in candidates:
        unique.setdefault((candidate.group.service, candidate.failure.key), candidate)
    return Correlation(list(unique.values()), relations, changes, signal)


@dataclass
class _Incident:
    """What every hypothesis is scored against."""

    relations: list[Relation]
    causes: dict[str, set[str]]  # service -> failure keys its own messages match
    erroring: set[str]
    start: float
    span: float


def _score(group: Group, failure: Failure, incident: _Incident) -> Candidate:
    factors: list[str] = []
    score = 0.0

    def add(points: float, why: str) -> None:
        nonlocal score
        score += points
        factors.append(f"{points:+.1f} {why}")

    add(3.0 * failure.weight, f"message is direct evidence of {failure.label.lower()}")
    add(1.5 * _SEVERITY.get(group.level, 0), f"severity {group.level.value}")
    seen = _seconds(group.first_seen)
    if seen is not None:
        add(1.5 * (1 - (seen - incident.start) / incident.span) if incident.span else 1.5,
            "position in the incident window")
    dependents = sorted(downstream_of(group.service, incident.relations))
    if dependents:
        add(min(len(dependents), 3) * 0.9, f"failures trace back to it from: {', '.join(dependents)}")
    mentioned = {r.target for r in incident.relations if r.source == group.service and r.kind == "mentions"}
    blamed = sorted(t for t in mentioned if failure.key in incident.causes.get(t, ()))
    if blamed:
        add(-1.5, f"reports the same failure about {', '.join(blamed)}")
    if group.count > 1:
        add(min(group.count, 20) / 20, f"repeated {group.count} times")
    if SYMPTOM.search(group.sample.message):
        add(-1.5, "wording describes a downstream symptom")
    upstream = sorted(mentioned & incident.erroring)
    if upstream and SYMPTOM.search(group.text):
        add(-1.0, f"points at another failing service: {', '.join(upstream)}")
    return Candidate(group, failure, round(score, 2), factors, dependents)


def downstream_of(service: str, relations: list[Relation]) -> set[str]:
    """Services that point, directly or through others, at `service`."""
    reached: set[str] = set()
    frontier = {service}
    while frontier:
        frontier = {r.source for r in relations if r.target in frontier} - reached - {service}
        reached |= frontier
    return reached
