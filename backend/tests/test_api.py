from fastapi.testclient import TestClient

from sentinel.api import create_app
from sentinel.config import Settings, allow_port
from sentinel.ingest import safe_name
from sentinel.retrieval.index import HashEmbedder
from sentinel.service import Service

from .conftest import SCENARIOS

POOL = SCENARIOS / "db-pool-exhaustion"


def upload(client):
    files = [("logs", (p.name, p.read_bytes())) for p in sorted((POOL / "logs").iterdir())]
    files += [("runbooks", (p.name, p.read_bytes())) for p in sorted((POOL / "runbooks").iterdir())]
    response = client.post("/api/investigations", files=files, data={"name": "checkout outage"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_end_to_end(client):
    run_id = upload(client)
    report = client.get(f"/api/investigations/{run_id}/report.json").json()
    assert report["probable_root_cause"]["service"] == "orders-api"
    assert report["verification_results"]["status"] == "verified"

    record = report["supporting_evidence"][0]["record_id"]
    page = client.get(f"/api/investigations/{run_id}/logs", params={"record": record, "limit": 50}).json()
    assert any(r["record_id"] == record for r in page["records"]) and len(page["records"]) <= 50

    found = client.get(f"/api/investigations/{run_id}/logs", params={"q": "QueuePool", "level": "error"}).json()
    assert found["total"] == 14
    assert client.get(f"/api/investigations/{run_id}/logs", params={"q": "%' OR 1=1 --"}).json()["total"] == 0
    assert client.get(f"/api/investigations/{run_id}/facets").json()["histogram"]

    assert client.patch(f"/api/investigations/{run_id}", json={"workflow": "resolved"}).status_code == 200
    assert client.get("/api/analytics").json()["investigations"] == 1
    assert client.delete(f"/api/investigations/{run_id}").status_code == 204
    assert client.get(f"/api/investigations/{run_id}").status_code == 404


def test_editing_a_runbook_is_detected_on_reverify(client):
    run_id = upload(client)
    collection = next(c for c in client.get("/api/collections").json())
    client.post("/api/runbooks", data={"collection": collection["name"]},
                files=[("files", ("db-connection-pool.md", b"# Changed\n\n## Remediation\n1. Something else.\n"))])
    assert client.post(f"/api/investigations/{run_id}/verify").json()["verification_results"]["status"] == "unverified"


def test_state_survives_restart(settings):
    first = TestClient(create_app(settings, Service(settings, embedder=HashEmbedder())))
    run_id = upload(first)
    second = TestClient(create_app(settings, Service(settings, embedder=HashEmbedder())))
    assert second.get(f"/api/investigations/{run_id}").status_code == 200


def test_sample_incidents(client):
    names = [s["name"] for s in client.get("/api/scenarios").json()]
    assert len(names) >= 6
    assert client.post(f"/api/scenarios/{names[0]}/investigate").status_code == 201
    assert client.post("/api/scenarios/nope/investigate").status_code == 404
    assert client.post("/api/scenarios/..%2F..%2Fetc/investigate").status_code in (404, 405)


def test_upload_validation(client):
    def post(name, data):
        return client.post("/api/investigations", files=[("logs", (name, data))])

    assert post("a.exe", b"x").status_code == 422
    assert post("a.log", b"\x00\x01").status_code == 422
    assert post("a.log", b"\xff\xfe\xfa").status_code == 422
    assert post("a.log", b"   ").status_code == 422
    assert post("a.log", b"x" * (5 * 1024 * 1024 + 1)).status_code == 422
    assert post("a.log", b"x" * (21 * 1024 * 1024)).status_code == 413
    bad = client.post("/api/investigations", files=[("logs", ("a.log", b"ERROR x"))], data={"collection_ids": "nope"})
    assert bad.status_code == 422


def test_filenames_cannot_traverse():
    assert safe_name("../../etc/passwd.log") == "passwd.log"
    assert safe_name("..\\..\\win.log") == "win.log"
    assert "<" not in safe_name("<script>.log")


def test_cross_origin_and_foreign_hosts_are_refused(client):
    assert client.post("/api/scenarios/x/investigate", headers={"origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400


def test_security_headers_and_no_secrets(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-value-not-real-000000")
    response = client.get("/api/providers")
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert "sk-ant" not in response.text and "sk-ant" not in client.get("/api/settings").text


def test_settings_default_to_local_only_and_reject_unknown_fields(client):
    policy = client.get("/api/settings").json()
    assert policy["local_only"] is True and policy["allow_cloud"] is False
    assert client.put("/api/settings", json={**policy, "api_key": "x"}).status_code == 422
    assert client.put("/api/settings", json={**policy, "local_only": False, "allow_cloud": True}).status_code == 200


def test_rate_limit(settings):
    limited = settings.model_copy(update={"rate_limit_per_minute": 3})
    client = TestClient(create_app(limited, Service(limited, embedder=HashEmbedder())))
    assert [client.get("/api/health").status_code for _ in range(4)][-1] == 429


def test_unknown_paths_do_not_leak_files(client):
    assert client.get("/api/nothing").status_code == 404
    assert client.get("/..%2F..%2Fpyproject.toml").status_code == 404


def test_ui_origin_is_allowed_on_a_custom_port(tmp_path):
    settings = Settings(db_path=tmp_path / "p.db", embedder="hash")
    allow_port(settings, 9123)
    client = TestClient(create_app(settings))
    for host in ("127.0.0.1", "localhost"):
        response = client.post("/api/scenarios/nope/investigate", headers={"Origin": f"http://{host}:9123"})
        assert response.status_code == 404  # passed the origin check
    foreign = {"Origin": "http://evil.example:9123"}
    assert client.post("/api/scenarios/nope/investigate", headers=foreign).status_code == 403
