"""Measure the pipeline against the synthetic scenarios. Every number here is computed at run time."""

import argparse
import json
import time
from pathlib import Path

from .analysis import Result, investigate
from .config import get_settings
from .logs.parser import parse_log
from .retrieval.index import Embedder, make_embedder
from .retrieval.markdown import make_document
from .schemas import Category, IncidentReport, ItemStatus
from .service import read_folder

SIGNAL = {Category.CRITICAL, Category.ERROR, Category.WARNING}


def run_scenario(folder: Path, embedder: Embedder) -> tuple[Result, dict, dict[str, str]]:
    logs = read_folder(folder / "logs")
    runbooks = dict(read_folder(folder / "runbooks"))
    records = [r for name, text in logs for r in parse_log(name, text)]
    documents = [make_document("bench", name, text) for name, text in runbooks.items()]
    result = investigate(records, documents, embedder)
    return result, json.loads((folder / "expected.json").read_text("utf-8")), runbooks


def score(folder: Path, embedder: Embedder) -> dict:
    started = time.perf_counter()
    result, expected, runbooks = run_scenario(folder, embedder)
    latency = (time.perf_counter() - started) * 1000
    report = result.report
    labels = {k: set(v) for k, v in expected["labels"].items()}
    category = {r.record_id: g.category for g in result.groups for r in g.records}
    flagged = {rid for rid, c in category.items() if c in SIGNAL}
    hit = flagged & labels["incident"]
    cause = report.probable_root_cause
    correct = (cause is None and expected["root_service"] is None) or (
        cause is not None and cause.service == expected["root_service"]
        and cause.category == expected["root_category"])

    items = report.remediation_checklist
    verified = unsupported = 0
    for item in items:
        # checked against the file text directly, independently of the verification engine
        lines = runbooks[item.citation.source_path].replace("\r\n", "\n").split("\n")
        cited = "\n".join(lines[item.citation.line_start - 1:item.citation.line_end])
        verified += item.citation.verification_status == ItemStatus.VERIFIED and item.citation.passage in cited
        unsupported += any(command not in cited for command in item.commands) or item.citation.passage not in cited
    sources = {i.citation.source_path for i in items}
    try:
        IncidentReport.model_validate_json(report.model_dump_json())
        valid = True
    except ValueError:
        valid = False
    again = run_scenario(folder, embedder)[0].report
    return {
        "scenario": folder.name,
        "expected": expected["root_category"] or "inconclusive",
        "got": cause.category if cause else "inconclusive",
        "root_cause_correct": correct,
        "runbook_correct": sources == ({expected["runbook"]} if expected["runbook"] else set()),
        "critical_precision": len(hit) / len(flagged) if flagged else 1.0,
        "critical_recall": len(hit) / len(labels["incident"]) if labels["incident"] else 1.0,
        "noise_rejection": len(labels["noise"] - flagged) / len(labels["noise"]),
        "citations_correct": verified, "remediation_steps": len(items), "unsupported_steps": unsupported,
        "schema_valid": valid,
        "deterministic": again.model_dump_json() == report.model_dump_json(),
        "verification": report.verification_results.status.value,
        "latency_ms": round(latency),
        "records": len(result.records),
    }


def run(folder: Path, embedder: Embedder) -> dict:
    rows = [score(p, embedder) for p in sorted(folder.iterdir()) if (p / "expected.json").is_file()]
    if not rows:
        raise SystemExit(f"no scenarios in {folder}; run scripts/generate_scenarios.py")
    mean = lambda key: round(sum(r[key] for r in rows) / len(rows), 3)  # noqa: E731
    steps = sum(r["remediation_steps"] for r in rows)
    return {"embedder": embedder.name, "scenarios": rows, "summary": {
        "scenarios": len(rows),
        "root_cause_accuracy": mean("root_cause_correct"),
        "runbook_selection_accuracy": mean("runbook_correct"),
        "critical_event_precision": mean("critical_precision"),
        "critical_event_recall": mean("critical_recall"),
        "noise_rejection_rate": mean("noise_rejection"),
        "citation_correctness": round(sum(r["citations_correct"] for r in rows) / steps, 3) if steps else None,
        "unsupported_remediation_rate": round(sum(r["unsupported_steps"] for r in rows) / steps, 3) if steps else None,
        "schema_validity": mean("schema_valid"),
        "determinism": mean("deterministic"),
        "mean_latency_ms": round(mean("latency_ms")),
    }}


def main():
    settings = get_settings()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--embedder", choices=["hash", "auto", "st"], default="hash")
    parser.add_argument("--json", type=Path, help="also write the full results to this file")
    args = parser.parse_args()
    results = run(settings.scenarios_dir, make_embedder(args.embedder, settings.embedding_model))
    for row in results["scenarios"]:
        print(f"{row['scenario']:24} expected={row['expected']:19} got={row['got']:19} "
              f"steps={row['remediation_steps']:2} P={row['critical_precision']:.2f} R={row['critical_recall']:.2f} "
              f"{row['latency_ms']}ms {row['verification']}")
    print(json.dumps({"embedder": results["embedder"], **results["summary"]}, indent=2))
    if args.json:
        args.json.write_text(json.dumps(results, indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    main()
