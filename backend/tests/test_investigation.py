import json

import pytest

from sentinel.benchmark import run as run_benchmark
from sentinel.retrieval.index import HashEmbedder, Index
from sentinel.retrieval.markdown import chunk_document, make_document
from sentinel.schemas import IncidentReport, ReportStatus, Role, Verification

from .conftest import SCENARIOS, load, run


def test_benchmark_regression():
    """Floors for the synthetic set. They guard against regressions, not real-world accuracy."""
    summary = run_benchmark(SCENARIOS, HashEmbedder())["summary"]
    assert summary["root_cause_accuracy"] == 1.0
    assert summary["runbook_selection_accuracy"] == 1.0
    assert summary["unsupported_remediation_rate"] == 0.0
    assert summary["citation_correctness"] == 1.0
    assert summary["schema_validity"] == summary["determinism"] == 1.0
    assert summary["critical_event_recall"] >= 0.95
    assert summary["critical_event_precision"] >= 0.75
    assert summary["noise_rejection_rate"] >= 0.95


def test_report_identifies_origin_and_symptoms(pool):
    report = pool[2].report
    assert report.probable_root_cause.service == "orders-api"
    assert report.verification_results.status == Verification.VERIFIED
    roles = {(t.service, t.role) for t in report.timeline}
    assert ("orders-api", Role.INITIATING) in roles and ("checkout-web", Role.SYMPTOM) in roles
    assert all(i.requires_human_review and i.citation.passage for i in report.remediation_checklist)


def test_report_json_is_strict(pool):
    data = json.loads(pool[2].report.model_dump_json())
    IncidentReport.model_validate_json(json.dumps(data))
    with pytest.raises(ValueError):
        IncidentReport.model_validate_json(json.dumps({**data, "surprise": 1}))
    with pytest.raises(ValueError):
        IncidentReport.model_validate_json(json.dumps({**data, "severity": "apocalyptic"}))
    with pytest.raises(ValueError):
        IncidentReport.model_validate_json(json.dumps({**data, "status": "inconclusive"}))
    with pytest.raises(ValueError):
        IncidentReport.model_validate_json("{not json")


def test_earliest_event_is_not_assumed_to_be_the_cause():
    logs = {"a.log": "\n".join([
        "2026-01-01T09:00:00Z WARN [cron] report job slow",
        "2026-01-01T10:00:00Z ERROR [db] FATAL: too many clients already",
        "2026-01-01T10:00:05Z ERROR [web] request failed: upstream db returned 503",
    ])}
    assert run(logs).report.probable_root_cause.service == "db"


def test_insufficient_evidence_is_inconclusive():
    report = run({"a.log": "2026-01-01T10:00:00Z ERROR [web] request failed with 502"}).report
    assert report.status == ReportStatus.INCONCLUSIVE and report.probable_root_cause is None
    assert report.remediation_checklist == [] and report.confidence.score == 0
    assert any("Missing evidence" in line for line in report.investigation_limitations)


def test_contradictory_evidence_is_inconclusive_with_alternatives():
    logs = {"a.log": "\n".join([
        "2026-01-01T10:00:00Z ERROR [alpha] OutOfMemoryError: Java heap space",
        "2026-01-01T10:00:00Z ERROR [beta] write failed: no space left on device",
    ])}
    report = run(logs).report
    assert report.status == ReportStatus.INCONCLUSIVE
    assert {h.service for h in report.alternative_hypotheses} == {"alpha", "beta"}


def test_unseen_failure_in_a_different_format():
    logs = {"host.log": "\n".join([
        "Jan  5 12:00:00 node7 ingest[12]: info: batch accepted",
        "Jan  5 12:00:09 node7 ingest[12]: error: write failed: ENOSPC no space left on device",
        "Jan  5 12:00:12 node7 query[9]: error: request failed: upstream ingest unavailable",
    ])}
    runbooks = {"storage.md": "# Disk space\n\n## Remediation\n1. Expand the storage volume.\n"}
    report = run(logs, runbooks).report
    assert (report.probable_root_cause.service, report.probable_root_cause.category) == ("ingest", "disk_full")
    assert [i.description for i in report.remediation_checklist] == ["Expand the storage volume."]


def test_no_applicable_runbook_means_no_invented_steps():
    records, documents = load("db-pool-exhaustion")
    logs = {"a.log": "2026-01-01T10:00:00Z ERROR [db] FATAL: too many clients already"}
    report = run(logs, {d.path: d.content for d in documents if d.path == "onboarding.md"}).report
    assert report.remediation_checklist == [] and report.citations == []
    assert report.verification_results.status == Verification.PARTIALLY_VERIFIED


def test_empty_signal():
    report = run({"a.log": "2026-01-01T10:00:00Z INFO [web] ok"}).report
    assert report.incident_title == "No incident signals found"


def test_chunks_keep_exact_lines_and_ignore_headings_inside_code():
    document = make_document("c", "a.md", "# T\n\n## Remediation\n```bash\n# not a heading\ndf -h\n```\n")
    chunk = chunk_document(document)[-1]
    assert chunk.section == "T > Remediation"
    assert chunk.text == "\n".join(document.content.split("\n")[chunk.line_start - 1:chunk.line_end])


def test_indexing_is_incremental():
    cache = {}
    chunks = chunk_document(make_document("c", "a.md", "# T\n\n## A\none\n\n## B\ntwo\n"))
    load_cache = lambda _, keys: {k: cache[k] for k in keys if k in cache}  # noqa: E731
    save_cache = lambda _, vectors: cache.update(vectors)  # noqa: E731
    assert Index(chunks, HashEmbedder(), load_cache, save_cache).embedded == 2
    assert Index(chunks, HashEmbedder(), load_cache, save_cache).embedded == 0
