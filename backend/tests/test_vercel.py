"""The Vercel entrypoint and its project files."""

import importlib.util
import json
import os
import re

import pytest
from fastapi.testclient import TestClient

from sentinel.config import ROOT, get_settings

URL = "https://sentinel-demo.vercel.app"
PAYLOAD_LIMIT = 4_500_000  # Vercel Functions refuse larger request bodies before the app sees them


@pytest.fixture
def load(tmp_path, monkeypatch):
    """Import app.py as Vercel does, with a private copy of the environment."""

    def load(**env):
        clean = {k: v for k, v in os.environ.items() if not k.startswith(("SENTINEL_", "VERCEL", "ANTHROPIC"))}
        monkeypatch.setattr(os, "environ", clean | {"SENTINEL_DB_PATH": str(tmp_path / "t" / "sentinel.db")} | env)
        get_settings.cache_clear()
        spec = importlib.util.spec_from_file_location("vercel_entry", ROOT / "app.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.app

    yield load
    get_settings.cache_clear()


def visitor(app, url=URL):
    return TestClient(app, base_url=url, headers={"origin": url})


def test_entrypoint_is_always_the_restricted_demo(load):
    client = visitor(load(SENTINEL_PUBLIC_DEMO="false"))
    assert client.get("/api/health").json()["status"] == "ok"
    data = client.get("/api/analytics").json()
    assert data["public_demo"] is True
    assert data["upload_limits"]["request_bytes"] < PAYLOAD_LIMIT
    assert data["upload_limits"]["file_bytes"] <= data["upload_limits"]["request_bytes"]
    assert client.put("/api/settings", json=client.get("/api/settings").json()).status_code == 403
    assert all(not p["permitted"] for p in client.get("/api/providers").json()["providers"])


def test_vercel_hosts_and_the_project_domain_are_accepted(load):
    app = load(VERCEL_PROJECT_PRODUCTION_URL="triage.example.org")
    assert visitor(app).get("/api/health").status_code == 200
    assert visitor(app, "https://triage.example.org").get("/api/health").status_code == 200
    assert visitor(app, "https://evil.example").get("/api/health").status_code == 400


def test_sample_incident_runs_with_verified_citations(load):
    client = visitor(load())
    created = client.post("/api/scenarios/db-pool-exhaustion/investigate")
    assert created.status_code == 201, created.text
    report = client.get(f"/api/investigations/{created.json()['id']}/report.json").json()
    assert report["status"] == "root_cause_identified" and report["analysis"]["provider"] == "rules"
    assert report["verification_results"]["status"] == "verified" and report["citations"]


def test_uploads_over_the_demo_limit_are_refused(load):
    response = visitor(load()).post("/api/investigations", files=[("logs", ("a.log", b"x" * 4_300_000))])
    assert response.status_code == 413 and "4 MB" in response.json()["detail"]


def test_results_missing_from_this_instance_are_announced(load, tmp_path):
    client = visitor(load())
    assert client.get("/api/analytics").json()["workspace_reset"] is False
    run_id = client.post("/api/scenarios/db-pool-exhaustion/investigate").json()["id"]
    assert client.get("/api/analytics").json()["workspace_reset"] is False
    for stored in (tmp_path / "t" / "sessions").glob("*.db"):
        stored.unlink()  # what a request sees when another instance answers it
    assert client.get("/api/analytics").json()["workspace_reset"] is True
    missing = client.get(f"/api/investigations/{run_id}")
    assert missing.status_code == 404 and "temporar" in missing.json()["detail"]
    assert visitor(client.app).get("/api/analytics").json()["workspace_reset"] is False


def test_project_files():
    config = json.loads((ROOT / "vercel.json").read_text("utf-8"))
    assert config["framework"] == "fastapi" and "run build" in config["buildCommand"]
    function = config["functions"]["app.py"]
    assert function["includeFiles"].startswith("{frontend/dist/**") and function["maxDuration"] <= 300
    assert (ROOT / ".python-version").read_text("utf-8").strip() in ("3.12", "3.13", "3.14")


def test_vercel_installs_the_same_pinned_versions_as_the_image():
    def pins(path):
        return set(re.findall(r"^[\w.-]+==[\w.]+$", path.read_text("utf-8"), re.M))

    assert pins(ROOT / "requirements.txt") == pins(ROOT / "backend" / "requirements-deploy.txt")
    assert any(p.startswith("fastapi==") for p in pins(ROOT / "requirements.txt"))


def test_log_pages_stay_within_the_platform_response_limit(load):
    client = visitor(load())
    trace = b"2026-01-01T10:00:00Z ERROR [api] disk full\n" + (b"    at frame " + b"x" * 7000 + b"\n") * 540
    run_id = client.post("/api/investigations", files=[("logs", ("traces.log", trace))]).json()["id"]
    response = client.get(f"/api/investigations/{run_id}/logs", params={"limit": 500})
    assert response.status_code == 200 and len(response.content) < PAYLOAD_LIMIT
    assert response.json()["records"][0]["raw"].endswith("[shortened in this demo]")
