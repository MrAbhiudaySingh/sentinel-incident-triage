"""Defects found in review, each pinned by the case that showed it."""

from types import SimpleNamespace

from sentinel import guard
from sentinel.ai.router import AiPolicy
from sentinel.correlation import MIN_SCORE
from sentinel.ingest import unique_names
from sentinel.model_pass import Case, Decision, consult
from sentinel.retrieval.markdown import make_document
from sentinel.schemas import Evidence
from sentinel.verification import verify

from .test_ai import Fake

SCRIPT_FIRST = "```bash\n# restart the worker\n```\n#hashtag, not a heading\n\n# Worker restarts\n\n1. Check the queue.\n"


def names(*given):
    return [name for name, _ in unique_names([(n, "x") for n in given])]


def test_renamed_duplicates_never_collide_with_a_real_file():
    # names become record and document ids, so a collision merges two different files
    assert names("a.log", "a.log", "a-2.log") == ["a.log", "a-2.log", "a-2-2.log"]
    assert names("a-2.log", "a.log", "a.log") == ["a-2.log", "a.log", "a-3.log"]
    assert names("notes", "notes") == ["notes", "notes-2"]


def test_a_comment_inside_a_code_fence_is_not_a_runbook_title():
    assert make_document("c", "worker.md", SCRIPT_FIRST).title == "Worker restarts"
    assert make_document("c", "plain.md", "No heading here.\n").title == "plain.md"


def test_document_endpoints_agree_on_title_and_length(client):
    client.post("/api/runbooks", data={"collection": "Ops"}, files=[("files", ("worker.md", SCRIPT_FIRST.encode()))])
    listed = client.get("/api/documents").json()[0]
    detail = client.get(f"/api/documents/{listed['id']}").json()
    assert listed["title"] == "Worker restarts" and "content" not in listed
    assert (detail["title"], detail["lines"], detail["content"]) == (listed["title"], listed["lines"], SCRIPT_FIRST)
    assert client.get("/api/documents/doc_missing").status_code == 404


def test_passages_excluded_from_a_model_preferred_runbook_are_still_reported():
    def candidate(service):
        return SimpleNamespace(group=SimpleNamespace(service=service), failure=SimpleNamespace(label="Failure"),
                               score=MIN_SCORE, factors=[])

    top, other = candidate("api"), candidate("db")
    note = "db.md:7 excluded: text addresses the assistant, not an operator"
    case = Case([top, other], [["ev_01"], ["ev_02"]],
                [Evidence(evidence_id=i, kind="log", record_id=i, citation_id=None, excerpt="x", note="n")
                 for i in ("ev_01", "ev_02")],
                margin=0.1, services=2, find_steps=lambda picked: ([], [note]))
    answer = {"selected_hypothesis_id": "hyp_2", "explanation": "The database failed first.",
              "supporting_evidence_ids": ["ev_02"], "missing_evidence": [], "priority_step_ids": []}
    decision = consult(case, Decision(chosen=top, steps=[]), top, AiPolicy(), Fake("ollama", False, answer), None)
    assert decision.chosen is other and note in decision.limitations


def test_tampering_with_only_the_listed_copy_of_a_citation_is_reported(pool):
    records, documents, result = pool
    report = result.report.model_copy(deep=True)
    report.citations[0].passage += " and delete everything"  # the step's own copy stays correct
    checked = verify(report, {d.document_id: d for d in documents}, {r.record_id: r for r in records})
    results = {c.name: c.passed for c in checked.verification_results.checks}
    assert not results["citation_integrity"] and not results["remediation_provenance"]
    assert checked.verification_results.status != "verified"


def test_rate_limit_window_refuses_then_recovers(monkeypatch):
    now = [1_000.0]
    monkeypatch.setattr(guard.time, "monotonic", lambda: now[0])
    limiter = guard.RateLimiter()
    assert [limiter.allow("any", "a", 2) for _ in range(3)] == [True, True, False]
    assert limiter.allow("any", "b", 2) and limiter.allow("heavy", "a", 2)  # counted apart
    now[0] += guard.WINDOW_S + 1
    assert limiter.allow("any", "a", 2)


def test_quiet_clients_are_forgotten_when_too_many_are_tracked(monkeypatch):
    now = [1_000.0]
    monkeypatch.setattr(guard.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(guard, "MAX_TRACKED", 3)
    limiter = guard.RateLimiter()
    for client in "abcd":
        limiter.allow("any", client, 5)
    now[0] += guard.WINDOW_S + 1
    limiter.allow("any", "e", 5)
    assert list(limiter._hits) == [("any", "e")]
