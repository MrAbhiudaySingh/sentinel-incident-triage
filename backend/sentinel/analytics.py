"""Totals over stored investigations. Pure: it is given the rows and invents nothing."""

from collections import Counter
from typing import Any

from .schemas import ACTIVE_WORKFLOWS

TOP_SERVICES = 8
DAYS_SHOWN = 30
RECORD_TOTALS = ("total_records", "noise_records", "signal_records")


def summarise(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """`rows` are investigation summaries as `Store.investigations` returns them."""

    def count(key: str) -> dict[str, int]:
        return dict(Counter(r[key] for r in rows if r[key]))

    services = Counter(s for r in rows for s in r["services"])
    days = Counter(r["created_at"][:10] for r in rows)
    durations = sorted(r["duration_ms"] for r in rows)
    return {
        "investigations": len(rows),
        "active": sum(r["workflow"] in ACTIVE_WORKFLOWS for r in rows),
        "severity": count("severity"), "outcome": count("outcome"), "verification": count("verification"),
        "root_categories": count("root_category"), "workflow": count("workflow"),
        "services": [{"name": n, "incidents": c} for n, c in services.most_common(TOP_SERVICES)],
        "activity_by_day": [{"day": d, "investigations": days[d]} for d in sorted(days)[-DAYS_SHOWN:]],
        "records": {k: sum(r["noise"][k] for r in rows) for k in RECORD_TOTALS},
        "median_duration_ms": durations[len(durations) // 2] if durations else 0,  # the upper median
    }
