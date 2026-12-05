"""Behaviour that only matters when SENTINEL is published as a shared demonstration."""

import logging
import os
import tempfile
import time

import pytest
from fastapi.testclient import TestClient

from sentinel.__main__ import server_options
from sentinel.api import create_app
from sentinel.config import Settings
from sentinel.retrieval.index import HashEmbedder
from sentinel.service import Service

from .test_api import POOL, upload

URL = "https://sentinel-abc123.a.run.app"


def demo_settings(tmp_path, **changes):
    values = dict(_env_file=None, db_path=tmp_path / "demo" / "sentinel.db", frontend_dir=tmp_path / "dist",
                  embedder="hash", public_demo=True, allowed_hosts="localhost,127.0.0.1,*.run.app", model_retries=0)
    return Settings(**(values | changes))


@pytest.fixture
def demo(tmp_path):
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "index.html").write_text("<!doctype html><title>SENTINEL</title>", "utf-8")
    settings = demo_settings(tmp_path)
    return create_app(settings, Service(settings, embedder=HashEmbedder()))


def visitor(app, **headers):
    return TestClient(app, base_url=URL, headers={"origin": URL, **headers})


def workspaces(tmp_path):
    return list((tmp_path / "demo" / "sessions").glob("*.db"))


def test_local_default_stays_on_loopback(monkeypatch):
    monkeypatch.setenv("PORT", "9999")
    options = server_options(Settings(_env_file=None), None)
    assert options["host"] == "127.0.0.1" and options["port"] == 8000


def test_public_demo_listens_for_cloud_run(monkeypatch, tmp_path):
    monkeypatch.setenv("PORT", "9999")
    options = server_options(demo_settings(tmp_path), None)
    assert options["host"] == "0.0.0.0" and options["port"] == 9999
    assert options["access_log"] is False and options["server_header"] is False
    assert options["timeout_graceful_shutdown"] > 0


def test_health_page_and_api_on_a_run_app_host(demo):
    client = visitor(demo)
    assert client.get("/api/health").json()["status"] == "ok"
    page = client.get("/")
    assert "SENTINEL" in page.text and "max-age" in page.headers["strict-transport-security"]
    assert client.get("/api/analytics").json()["public_demo"] is True
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400


def test_session_cookie_is_protected(demo):
    cookie = visitor(demo).get("/").headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "max-age" in cookie
    secure = visitor(demo).get("/", headers={"x-forwarded-proto": "https"}).headers["set-cookie"].lower()
    assert "secure" in secure


def test_visitors_cannot_see_or_delete_each_others_data(demo, tmp_path):
    first, second = visitor(demo), visitor(demo)
    first.get("/"), second.get("/")
    run_id = upload(first)
    assert first.get(f"/api/investigations/{run_id}").status_code == 200
    assert second.get("/api/investigations").json() == []
    assert second.get(f"/api/investigations/{run_id}").status_code == 404
    assert second.delete(f"/api/investigations/{run_id}").status_code == 404
    assert len(workspaces(tmp_path)) == 1  # a delete that finds nothing stores nothing


def test_reading_alone_stores_nothing(demo, tmp_path):
    client = visitor(demo)
    for path in ("/", "/api/investigations", "/api/analytics", "/api/documents"):
        assert client.get(path).status_code == 200
    assert workspaces(tmp_path) == []


def test_forged_session_ids_never_become_paths(demo, tmp_path):
    client = visitor(demo, cookie="sentinel_workspace=../../escape")
    assert client.post("/api/scenarios/dns-resolution/investigate").status_code == 201
    assert not list(tmp_path.rglob("escape*"))


def test_idle_workspaces_are_deleted(demo, tmp_path):
    client = visitor(demo)
    client.get("/")
    run_id = upload(client)
    [stored] = workspaces(tmp_path)
    old = time.time() - 7200
    os.utime(stored, (old, old))
    visitor(demo).get("/api/investigations")
    assert workspaces(tmp_path) == []
    assert client.get(f"/api/investigations/{run_id}").status_code == 404


def test_restart_removes_what_an_earlier_process_stored(tmp_path):
    settings = demo_settings(tmp_path)
    first = visitor(create_app(settings, Service(settings, embedder=HashEmbedder())))
    first.get("/")
    upload(first)
    create_app(settings, Service(settings, embedder=HashEmbedder()))
    assert workspaces(tmp_path) == []


def test_storage_stays_under_its_caps(tmp_path):
    settings = demo_settings(tmp_path, max_sessions=2, session_grace_s=0)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    for _ in range(4):
        client = visitor(app)
        client.get("/")
        upload(client)
    assert len(workspaces(tmp_path)) <= 2


def test_a_full_workspace_refuses_new_uploads(tmp_path):
    settings = demo_settings(tmp_path, max_session_bytes=1)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    client = visitor(app)
    client.get("/")
    run_id = upload(client)
    response = client.post("/api/scenarios/dns-resolution/investigate")
    assert response.status_code == 507 and "full" in response.json()["detail"]
    assert client.delete(f"/api/investigations/{run_id}").status_code == 204


def test_deterministic_analysis_with_exact_citations(demo):
    client = visitor(demo)
    client.get("/")
    run_id = upload(client)
    report = client.get(f"/api/investigations/{run_id}/report.json").json()
    assert report["status"] == "root_cause_identified" and report["analysis"]["provider"] == "rules"
    assert report["verification_results"]["status"] == "verified"
    runbooks = {p.name: p.read_text("utf-8").splitlines() for p in (POOL / "runbooks").iterdir()}
    assert report["remediation_checklist"]
    for item in report["remediation_checklist"]:
        cited = item["citation"]
        lines = runbooks[cited["source_path"]][cited["line_start"] - 1:cited["line_end"]]
        assert cited["verification_status"] == "verified"
        assert cited["passage"].splitlines()[0].strip() in "\n".join(lines)


def test_visitors_cannot_change_the_ai_policy(demo):
    client = visitor(demo)
    policy = client.get("/api/settings").json()
    assert policy["local_only"] is True and policy["allow_cloud"] is False and policy["use_local_model"] is False
    changed = {**policy, "local_only": False, "allow_cloud": True}
    assert client.put("/api/settings", json=changed).status_code == 403
    assert client.get("/api/settings").json() == policy


def test_cloud_needs_the_operator_switch(tmp_path, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-value-not-a-key")
    for enabled in (False, True):
        settings = demo_settings(tmp_path / str(enabled), cloud_enabled=enabled)
        client = visitor(create_app(settings, Service(settings, embedder=HashEmbedder())))
        assert client.get("/api/settings").json()["allow_cloud"] is enabled
        response = client.get("/api/providers")
        assert "test-value-not-a-key" not in response.text
        cloud = next(p for p in response.json()["providers"] if p["cloud"])
        assert cloud["permitted"] is enabled


def test_enabled_cloud_without_credentials_falls_back_to_rules(tmp_path, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    settings = demo_settings(tmp_path, cloud_enabled=True)
    client = visitor(create_app(settings, Service(settings, embedder=HashEmbedder())))
    client.get("/")
    report = client.get(f"/api/investigations/{upload(client)}/report.json").json()
    assert report["analysis"]["provider"] == "rules"
    cloud = next(p for p in client.get("/api/providers").json()["providers"] if p["cloud"])
    assert cloud["available"] is False


def test_same_origin_is_required_for_writes(demo):
    path = "/api/scenarios/nope/investigate"
    assert visitor(demo).post(path).status_code == 404
    assert visitor(demo, origin="https://evil.run.app").post(path).status_code == 403
    assert visitor(demo, origin="null").post(path).status_code == 403


def test_rate_limit_follows_the_client_not_the_proxy(tmp_path):
    settings = demo_settings(tmp_path, analyses_per_minute=2)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    path = "/api/scenarios/nope/investigate"
    one = visitor(app, **{"x-forwarded-for": "203.0.113.5"})
    assert [one.post(path).status_code for _ in range(3)] == [404, 404, 429]
    other = visitor(app, **{"x-forwarded-for": "198.51.100.7"})
    assert other.post(path).status_code == 404
    # entries a client prepends to the header do not buy a fresh allowance
    spoof = visitor(app, **{"x-forwarded-for": "1.2.3.4, 203.0.113.5"})
    assert spoof.post(path).status_code == 429


def test_busy_server_refuses_instead_of_queueing(tmp_path):
    settings = demo_settings(tmp_path, max_concurrent_analyses=0)
    app = create_app(settings, Service(settings, embedder=HashEmbedder()))
    response = visitor(app).post("/api/scenarios/dns-resolution/investigate")
    assert response.status_code == 503 and response.headers["retry-after"]


def test_oversized_and_disallowed_uploads_are_refused(tmp_path):
    settings = demo_settings(tmp_path, max_request_bytes=2000, max_file_bytes=1000, max_log_records=3)
    client = visitor(create_app(settings, Service(settings, embedder=HashEmbedder())))

    def post(name, data):
        return client.post("/api/investigations", files=[("logs", (name, data))]).status_code

    assert post("a.log", b"x" * 3000) == 413
    assert post("a.log", b"x" * 1100) == 422
    assert post("a.sh", b"ERROR x") == 422
    assert post("a.log", b"ERROR x\n" * 10) == 422


def test_uploads_leave_no_temporary_files(demo, tmp_path, monkeypatch):
    spool = tmp_path / "spool"
    spool.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(spool))
    client = visitor(demo)
    big = b"2026-01-01T10:00:00Z INFO [api] ok\n" * 60_000  # past Starlette's 1 MB spool to disk
    assert client.post("/api/investigations", files=[("logs", ("a.log", big))]).status_code == 201
    assert client.post("/api/investigations", files=[("logs", ("a.exe", big))]).status_code == 422
    assert list(spool.iterdir()) == []


def test_database_files_are_never_served(demo):
    client = visitor(demo)
    client.get("/")
    upload(client)
    for path in ("/sentinel.db", "/sessions/", "/..%2Fdemo%2Fsentinel.db", "/%2e%2e/demo/sentinel.db"):
        assert b"SQLite format" not in client.get(path).content


def test_server_errors_do_not_log_or_return_log_content(tmp_path, caplog):
    settings = demo_settings(tmp_path)
    service = Service(settings, embedder=HashEmbedder())
    app = create_app(settings, service)

    def explode(name):
        raise RuntimeError("password=hunter2 from an uploaded line")

    service.run_scenario = explode
    with caplog.at_level(logging.ERROR):
        response = visitor(app).post("/api/scenarios/dns-resolution/investigate")
    assert response.status_code == 500 and "hunter2" not in response.text
    assert "RuntimeError" in caplog.text and "hunter2" not in caplog.text
