import pytest
from fastapi.testclient import TestClient

from sentinel.analysis import investigate
from sentinel.api import create_app
from sentinel.config import ROOT, Settings
from sentinel.ingest import read_folder
from sentinel.logs.parser import parse_log
from sentinel.retrieval.index import HashEmbedder
from sentinel.retrieval.markdown import make_document
from sentinel.service import Service

SCENARIOS = ROOT / "benchmarks" / "scenarios"


def load(name: str):
    folder = SCENARIOS / name
    records = [r for n, t in read_folder(folder / "logs") for r in parse_log(n, t)]
    documents = [make_document("test", n, t) for n, t in read_folder(folder / "runbooks")]
    return records, documents


def run(logs: dict[str, str], runbooks: dict[str, str] | None = None, **kwargs):
    records = [r for n, t in logs.items() for r in parse_log(n, t)]
    documents = [make_document("test", n, t) for n, t in (runbooks or {}).items()]
    return investigate(records, documents, HashEmbedder(), **kwargs)


@pytest.fixture
def settings(tmp_path):
    return Settings(_env_file=None, db_path=tmp_path / "test.db", frontend_dir=tmp_path / "none", embedder="hash",
                    ollama_url="http://127.0.0.1:9", model_retries=0)


@pytest.fixture
def client(settings):
    service = Service(settings, embedder=HashEmbedder())
    with TestClient(create_app(settings, service)) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def pool():
    records, documents = load("db-pool-exhaustion")
    return records, documents, investigate(records, documents, HashEmbedder())
