"""Parse plain-text and JSON-lines logs into records that keep their original lines."""

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, TypedDict

from ..schemas import LogLevel

MAX_LINE = 8_000
MAX_CONTINUATION = 500

LEVELS = {
    "trace": LogLevel.DEBUG, "debug": LogLevel.DEBUG,
    "info": LogLevel.INFO, "notice": LogLevel.INFO,
    "warn": LogLevel.WARNING, "warning": LogLevel.WARNING,
    "err": LogLevel.ERROR, "error": LogLevel.ERROR,
    "crit": LogLevel.CRITICAL, "critical": LogLevel.CRITICAL, "fatal": LogLevel.CRITICAL,
    "panic": LogLevel.CRITICAL, "emerg": LogLevel.CRITICAL, "alert": LogLevel.CRITICAL,
}

ISO = re.compile(r"^\[?(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d{1,9})?(?:Z|[+-]\d\d:?\d\d)?)\]?\s*")
SYSLOG = re.compile(r"^([A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d)\s+\S+\s+([\w.\-/]+)(?:\[\d+\])?:\s*")
EPOCH = re.compile(r"^(1[5-9]\d{8}(?:\.\d+)?)\s+")
LEVEL = re.compile(
    r"^\[?(TRACE|DEBUG|INFO|NOTICE|WARNING|WARN|ERROR|ERR|CRITICAL|CRIT|FATAL|PANIC|EMERG|ALERT)\b\]?:?\s*", re.I
)
INLINE_LEVEL = re.compile(r"\b(?:level|severity)=\"?(\w+)", re.I)
SERVICE_KV = re.compile(r"\b(?:service|svc|app|component)=\"?([\w.\-]+)", re.I)
SERVICE_BRACKET = re.compile(r"^\[([A-Za-z][\w.\-]{1,63})\]\s*")
SERVICE_PREFIX = re.compile(r"^([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+):\s+")
TRACE_ID = re.compile(r"\b(?:trace_?id|request_?id|req_id|correlation_?id)[=:]\"?([\w\-]{6,64})", re.I)


@dataclass
class Record:
    record_id: str
    file: str
    line_start: int
    line_end: int
    timestamp: str | None
    level: LogLevel
    service: str
    message: str
    raw: str
    stack: str | None = None
    trace_id: str | None = None


def normalise_timestamp(value: object) -> str | None:
    """Return UTC ISO-8601 with milliseconds, or None. Naive times are assumed UTC."""
    if value is None or isinstance(value, bool):
        return None
    try:
        if isinstance(value, (int, float)):
            seconds = value / 1000 if value > 1e11 else value
            parsed = datetime.fromtimestamp(seconds, UTC)
        else:
            text = str(value).strip().replace(",", ".")
            if re.fullmatch(r"[A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d", text):
                # syslog has no year; a fixed one keeps output deterministic
                parsed = datetime.strptime(f"2000 {text}", "%Y %b %d %H:%M:%S")
            elif re.fullmatch(r"\d{10}(\.\d+)?|\d{13}", text):
                return normalise_timestamp(float(text))
            else:
                parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    except (ValueError, OverflowError, OSError):
        return None


class Fields(TypedDict):
    """The parts of a record that come from the content of its first line."""

    timestamp: str | None
    level: LogLevel
    service: str
    message: str
    stack: str | None
    trace_id: str | None


def _first(data: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if data.get(key) not in (None, ""):
            return data[key]
    return None


def _parse_json(line: str) -> dict[str, Any] | None:
    if not line.startswith("{"):
        return None
    try:
        data = json.loads(line)
    except (json.JSONDecodeError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _parse_line(line: str, default_service: str) -> tuple[Fields, bool]:
    """Return record fields and whether the line starts a new event."""
    data = _parse_json(line)
    if data is not None:
        # JSON escapes can produce lone surrogates, which cannot be stored or serialised
        data = {k: v.encode("utf-8", "replace").decode() if isinstance(v, str) else v for k, v in data.items()}
        message = str(_first(data, "message", "msg", "event", "log") or line)
        stack = _first(data, "stack", "stack_trace", "stacktrace", "exception")
        if isinstance(stack, list):
            stack = "\n".join(map(str, stack)).encode("utf-8", "replace").decode()
        trace = _first(data, "trace_id", "traceId", "request_id", "correlation_id")
        return {
            "timestamp": normalise_timestamp(_first(data, "timestamp", "time", "ts", "@timestamp")),
            "level": LEVELS.get(str(_first(data, "level", "severity", "lvl") or "info").lower(), LogLevel.INFO),
            "service": str(_first(data, "service", "service_name", "app", "component") or default_service)[:64],
            "message": message,
            "stack": str(stack) if stack else None,
            "trace_id": str(trace)[:64] if trace else None,
        }, True

    rest, stamp, service, started = line, None, None, False
    if match := ISO.match(rest):
        stamp, rest, started = normalise_timestamp(match[1]), rest[match.end():], True
    elif match := SYSLOG.match(rest):
        stamp, service, rest, started = normalise_timestamp(match[1]), match[2], rest[match.end():], True
    elif match := EPOCH.match(rest):
        stamp, rest, started = normalise_timestamp(match[1]), rest[match.end():], True

    level = None
    if match := LEVEL.match(rest):
        level, rest, started = LEVELS[match[1].lower()], rest[match.end():], True
    if match := SERVICE_BRACKET.match(rest):
        service, rest = match[1], rest[match.end():]
    elif match := SERVICE_KV.search(rest):
        service = match[1]
    elif match := SERVICE_PREFIX.match(rest):
        service, rest = match[1], rest[match.end():]
    if level is None and (match := LEVEL.match(rest)):
        level, rest = LEVELS[match[1].lower()], rest[match.end():]
    if level is None and (match := INLINE_LEVEL.search(rest)):
        level = LEVELS.get(match[1].lower())
    trace = TRACE_ID.search(line)
    return {
        "timestamp": stamp,
        "level": level or LogLevel.INFO,
        "service": (service or default_service)[:64],
        "message": rest.strip() or line.strip(),
        "stack": None,
        "trace_id": trace[1] if trace else None,
    }, started


CONTINUATION = re.compile(r"^(\s+\S|Traceback |Caused by:|\.\.\. \d+ more|[\w.$]{1,120}(?:Error|Exception)\b)")


def parse_log(filename: str, text: str) -> list[Record]:
    default_service = re.sub(r"\.[^.]+$", "", filename)[:64] or "unknown"
    lines = text.splitlines()
    # In timestamped files any unrecognised line belongs to the event above it.
    timestamped = any(ISO.match(x) or SYSLOG.match(x) or EPOCH.match(x) for x in lines[:200])
    records: list[Record] = []
    for number, line in enumerate(lines, 1):
        line = line[:MAX_LINE]
        if not line.strip():
            continue
        fields, started = _parse_line(line, default_service)
        previous = records[-1] if records else None
        if timestamped:
            # "Error: ..." inside a trace looks like a level; only a timestamp or JSON starts a new event
            started = bool(ISO.match(line) or SYSLOG.match(line) or EPOCH.match(line) or _parse_json(line))
        continues = not started and (timestamped or CONTINUATION.match(line))
        if previous and continues and previous.line_end - previous.line_start < MAX_CONTINUATION:
            previous.raw += "\n" + line
            previous.line_end = number
            previous.stack = f"{previous.stack}\n{line}" if previous.stack else line
            continue
        records.append(Record(f"{filename}:{number}", filename, number, number, raw=line, **fields))
    return records
