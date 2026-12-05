"""Defects found in review, each pinned by the case that showed it."""

from sentinel.ingest import unique_names
from sentinel.retrieval.markdown import make_document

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
