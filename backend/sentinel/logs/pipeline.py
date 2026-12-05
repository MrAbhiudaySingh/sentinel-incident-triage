"""Deterministic grouping and noise filtering. Nothing is deleted: groups keep every record id."""

import hashlib
import re
from dataclasses import dataclass, field

from ..schemas import Category, LogLevel, NoiseStats
from .parser import Record
from .signatures import CHANGE, HEARTBEAT, match_failure

NOISE_REPEAT = 5

_MASKS = [
    (re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I), "<uuid>"),
    (re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b"), "<ip>"),
    (re.compile(r"\b(?:0x)?(?=[0-9a-f]*\d)[0-9a-f]{8,}\b", re.I), "<hex>"),
    (re.compile(r"\b(trace_?id|request_?id|req_id|correlation_?id|user_?id|order_?id)[=:]\S+", re.I), r"\1=<id>"),
    # numbers, but keep HTTP status codes meaningful
    (re.compile(r"(?<![A-Za-z\d])(?!(?:[45]\d\d)\b)\d+(?:\.\d+)?"), "<n>"),
]
EXCEPTION = re.compile(r"\b([A-Za-z_][\w.$]{0,120}(?:Error|Exception))\b")


def signature(message: str) -> str:
    for pattern, replacement in _MASKS:
        message = pattern.sub(replacement, message)
    return " ".join(message.split())[:240]


@dataclass
class Group:
    group_id: str
    service: str
    level: LogLevel
    signature: str
    records: list[Record] = field(default_factory=list)
    category: Category = Category.INFO

    @property
    def count(self) -> int:
        return len(self.records)

    @property
    def sample(self) -> Record:
        # prefer an occurrence that carries a stack trace
        return next((r for r in self.records if r.stack), self.records[0])

    @property
    def first_seen(self) -> str | None:
        return min((r.timestamp for r in self.records if r.timestamp), default=None)

    @property
    def last_seen(self) -> str | None:
        return max((r.timestamp for r in self.records if r.timestamp), default=None)

    @property
    def text(self) -> str:
        sample = self.sample
        return sample.message if not sample.stack else f"{sample.message}\n{sample.stack}"


def group_records(records: list[Record]) -> list[Group]:
    groups: dict[str, Group] = {}
    for record in records:
        sig = signature(record.message)
        if record.stack and (found := EXCEPTION.findall(record.stack)):
            sig = f"{sig} | {found[-1]}"
        key = f"{record.service}|{record.level.value}|{sig}"
        group_id = "grp_" + hashlib.sha256(key.encode()).hexdigest()[:10]
        group = groups.get(group_id)
        if group is None:
            group = groups[group_id] = Group(group_id, record.service, record.level, sig)
        group.records.append(record)
    for group in groups.values():
        group.category = classify(group)
    return list(groups.values())


def classify(group: Group) -> Category:
    """Repetition alone never turns an error into noise, and rarity never makes an event noise."""
    if group.level == LogLevel.CRITICAL:
        return Category.CRITICAL
    if group.level == LogLevel.ERROR:
        return Category.ERROR
    text = group.text
    if match_failure(text):
        return Category.WARNING
    if HEARTBEAT.search(text):
        return Category.NOISE
    if group.level == LogLevel.WARNING:
        return Category.WARNING
    if CHANGE.search(text) and group.count < NOISE_REPEAT:
        return Category.RELATED
    return Category.NOISE if group.count >= NOISE_REPEAT or group.level == LogLevel.DEBUG else Category.INFO


def noise_statistics(groups: list[Group]) -> NoiseStats:
    counts = {category: 0 for category in Category}
    for group in groups:
        counts[group.category] += group.count
    total = sum(counts.values())
    noise, info = counts[Category.NOISE], counts[Category.INFO]
    return NoiseStats(total_records=total, noise_records=noise, info_records=info,
                      signal_records=total - noise - info, groups=len(groups))
