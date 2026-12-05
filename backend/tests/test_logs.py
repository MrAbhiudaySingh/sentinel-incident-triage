from sentinel.logs.parser import normalise_timestamp, parse_log
from sentinel.logs.pipeline import group_records, noise_statistics
from sentinel.schemas import Category, LogLevel


def test_plain_json_and_syslog_formats():
    plain = parse_log("a.log", "2026-01-01 10:00:00,250 ERROR [billing] boom")[0]
    assert (plain.service, plain.level, plain.timestamp) == ("billing", LogLevel.ERROR, "2026-01-01T10:00:00.250Z")
    structured = parse_log("b.jsonl", '{"ts": 1767261600, "severity": "fatal", "app": "core", "msg": "down"}')[0]
    assert (structured.service, structured.level, structured.message) == ("core", LogLevel.CRITICAL, "down")
    syslog = parse_log("c.log", "Jan  5 12:00:00 host1 nginx[42]: error: upstream gone")[0]
    assert syslog.service == "nginx" and syslog.level == LogLevel.ERROR


def test_timezones_are_normalised_to_utc():
    assert normalise_timestamp("2026-01-01T15:30:00+05:30") == "2026-01-01T10:00:00.000Z"
    assert normalise_timestamp("not a time") is None


def test_multiline_stack_stays_with_its_event_and_keeps_original_lines():
    text = ("2026-01-01T10:00:00Z ERROR [api] send failed\n"
            "Error: getaddrinfo ENOTFOUND db.internal\n"
            "    at lookup (node:dns:108)\n"
            "2026-01-01T10:00:01Z INFO [api] next")
    first, second = parse_log("a.log", text)
    assert (first.line_start, first.line_end, second.line_start) == (1, 3, 4)
    assert first.raw == "\n".join(text.split("\n")[:3])
    assert "ENOTFOUND" in first.stack


def test_untimestamped_traceback_is_joined():
    text = 'ERROR worker failed\nTraceback (most recent call last):\n  File "x.py", line 1\nValueError: bad'
    assert len(parse_log("a.log", text)) == 1


def test_malformed_json_is_kept_as_text():
    record = parse_log("a.jsonl", '{"level": "error", broken')[0]
    assert record.raw == '{"level": "error", broken'


def test_deduplication_counts_occurrences_without_dropping_records():
    lines = [f"2026-01-01T10:00:{i:02d}Z INFO [api] GET /healthz 200 in {i}ms" for i in range(20)]
    groups = group_records(parse_log("a.log", "\n".join(lines)))
    assert len(groups) == 1 and groups[0].count == 20 and groups[0].category == Category.NOISE
    assert len({r.record_id for r in groups[0].records}) == 20


def test_repeated_errors_and_rare_events_are_not_noise():
    lines = [f"2026-01-01T10:00:{i:02d}Z ERROR [api] write failed {i}" for i in range(30)]
    lines.append("2026-01-01T10:01:00Z INFO [api] leader election took place")
    lines.append("2026-01-01T10:01:01Z INFO [api] deployment v2 rolled out")
    categories = {g.sample.message[:6]: g.category for g in group_records(parse_log("a.log", "\n".join(lines)))}
    assert categories["write "] == Category.ERROR
    assert categories["leader"] == Category.INFO
    assert categories["deploy"] == Category.RELATED


def test_status_codes_survive_signature_masking():
    groups = group_records(parse_log("a.log", "ERROR api returned 502\nERROR api returned 504"))
    assert len(groups) == 2
    assert noise_statistics(groups).signal_records == 2
