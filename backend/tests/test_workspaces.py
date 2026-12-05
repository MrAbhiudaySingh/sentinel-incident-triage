"""Demo storage is allocated only for valid input, and is never taken from a request that is using it."""

import os
import secrets
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from sentinel.api import create_app
from sentinel.demo import INSTANCE, NoRoom, Visit, Workspaces
from sentinel.retrieval.index import HashEmbedder
from sentinel.service import Service

from .test_api import upload
from .test_deployment import demo, demo_settings, visitor, workspaces  # noqa: F401  (demo is a fixture)

LOG = ("a.log", b"2026-01-01T10:00:00Z ERROR [ingest] no space left on device")
RUNBOOK = ("disk.md", b"# Disk space\n\n## Remediation\n1. Expand the volume.\n")

INVALID = [
    ("/api/investigations", {}),
    ("/api/investigations", {"content": b"not a form", "headers": {"content-type": "multipart/form-data; boundary=x"}}),
    ("/api/investigations", {"files": [("logs", ("a.log", b""))]}),
    ("/api/investigations", {"files": [("logs", ("a.exe", b"ERROR x"))]}),
    ("/api/investigations", {"files": [("logs", ("a.log", b"\x00\x01"))]}),
    ("/api/investigations", {"files": [("logs", LOG)], "data": {"collection_ids": "col_missing"}}),
    ("/api/investigations", {"files": [("logs", ("a.log", b"")), ("runbooks", RUNBOOK)]}),
    ("/api/investigations", {"files": [("logs", LOG), ("runbooks", ("r.exe", b"x"))]}),
    ("/api/runbooks", {"data": {"collection": "Ops"}}),
    ("/api/runbooks", {"data": {"collection": "Ops"}, "files": [("files", ("a.md", b"  "))]}),
    ("/api/scenarios/nope/investigate", {}),
    ("/api/investigations/run_missing/verify", {}),
]


@pytest.mark.parametrize("path,request_args", INVALID)
def test_a_request_that_is_refused_allocates_nothing(demo, tmp_path, path, request_args):  # noqa: F811
    response = visitor(demo).post(path, **request_args)
    assert 400 <= response.status_code < 500
    assert workspaces(tmp_path) == []


def test_too_many_records_store_nothing_not_even_the_uploaded_runbook(tmp_path):
    settings = demo_settings(tmp_path, max_log_records=1)
    client = visitor(create_app(settings, Service(settings, embedder=HashEmbedder())))
    two_lines = b"\n".join([LOG[1], LOG[1]])
    response = client.post("/api/investigations", files=[("logs", ("a.log", two_lines)), ("runbooks", RUNBOOK)])
    assert response.status_code == 422 and "records" in response.json()["detail"]
    assert workspaces(tmp_path) == [] and client.get("/api/collections").json() == []


def test_refused_requests_cannot_push_out_a_visitors_results(tmp_path):
    settings = demo_settings(tmp_path, max_sessions=2, session_grace_s=0)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    owner = visitor(app)
    run_id = upload(owner)
    for number in range(8):
        visitor(app, **{"x-forwarded-for": f"198.51.100.{number}"}).post("/api/investigations")
    assert owner.get(f"/api/investigations/{run_id}").status_code == 200


@pytest.mark.parametrize("failing", ["save_investigation", "log_activity"])
def test_a_storage_failure_leaves_no_new_workspace(tmp_path, failing):
    settings = demo_settings(tmp_path)
    service = Service(settings, embedder=HashEmbedder())
    app = create_app(settings, service)

    def broken(*args):
        raise sqlite3.OperationalError("disk I/O error at /secret/path")

    setattr(service.store, failing, broken)
    response = visitor(app).post("/api/investigations", files=[("logs", LOG)])
    assert response.status_code == 500 and "secret" not in response.text
    assert workspaces(tmp_path) == []


def test_a_failure_keeps_what_the_visitor_already_had(tmp_path):
    settings = demo_settings(tmp_path)
    service = Service(settings, embedder=HashEmbedder())
    app = create_app(settings, service)
    owner = visitor(app)
    run_id = upload(owner)

    def broken(*args):
        raise sqlite3.OperationalError("disk full")

    service.store.save_investigation = broken
    assert owner.post("/api/investigations", files=[("logs", LOG)]).status_code == 500
    assert owner.get(f"/api/investigations/{run_id}").status_code == 200


def test_a_full_demonstration_refuses_valid_uploads_without_evicting_recent_ones(tmp_path):
    settings = demo_settings(tmp_path, max_sessions=1, session_grace_s=600)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    owner = visitor(app)
    run_id = upload(owner)
    refused = visitor(app).post("/api/investigations", files=[("logs", LOG)])
    assert refused.status_code == 503 and "full" in refused.json()["detail"]
    assert owner.get(f"/api/investigations/{run_id}").status_code == 200


def test_concurrent_claims_never_exceed_the_cap(tmp_path):
    store = Workspaces(demo_settings(tmp_path, max_sessions=5, session_grace_s=600))

    def claim(_):
        try:
            Visit(store, secrets.token_urlsafe(24)).claim()
            return True
        except NoRoom:
            return False

    with ThreadPoolExecutor(16) as pool:
        assert sum(pool.map(claim, range(40))) == 5
    assert len(workspaces(tmp_path)) == 5


def test_a_workspace_in_use_is_neither_expired_nor_evicted(tmp_path):
    store = Workspaces(demo_settings(tmp_path, max_sessions=1, session_grace_s=0))
    busy = Visit(store, "a" * 32)
    path = busy.claim()
    os.utime(path, (time.time() - 7200,) * 2)
    store.open("b" * 32)
    with pytest.raises(NoRoom):
        Visit(store, "b" * 32).claim()
    assert path.is_file()
    busy.close(failed=False)
    assert Visit(store, "b" * 32).claim().is_file()


def test_history_spread_over_servers_is_reported(demo):  # noqa: F811
    client = visitor(demo)
    upload(client)
    assert client.get("/api/analytics").json()["workspace_reset"] is False
    assert INSTANCE in client.cookies["sentinel_saved"]
    token = client.cookies["sentinel_workspace"]
    elsewhere = visitor(demo, cookie=f"sentinel_workspace={token}; sentinel_saved=0badc0de.{INSTANCE}")
    assert elsewhere.get("/api/analytics").json()["workspace_reset"] is True
    forged = visitor(demo, cookie=f"sentinel_workspace={token}; sentinel_saved=../../x")
    assert forged.get("/api/analytics").json()["workspace_reset"] is False


def test_a_demo_returns_the_report_with_the_new_id(demo):  # noqa: F811
    client = visitor(demo)
    for response in (client.post("/api/investigations", files=[("logs", LOG)]),
                     client.post("/api/scenarios/db-pool-exhaustion/investigate")):
        body = response.json()
        assert response.status_code == 201
        assert body["investigation"] == client.get(f"/api/investigations/{body['id']}").json()


def test_a_local_install_returns_only_the_id(client):
    assert list(client.post("/api/investigations", files=[("logs", LOG)]).json()) == ["id"]
