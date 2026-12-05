"""Application services: the only layer that connects storage, analysis and model providers."""

import threading
from pathlib import Path

from .ai.providers import AnthropicProvider, OllamaProvider, Provider
from .ai.router import AiPolicy
from .analysis import investigate
from .config import Settings
from .ingest import IngestError, read_folder, unique_names
from .logs.parser import parse_log
from .retrieval.index import Embedder, Index, make_embedder
from .retrieval.markdown import chunk_document, make_document
from .schemas import IncidentReport
from .storage import Store
from .verification import verify


def _demo_policy(settings: Settings) -> AiPolicy:
    # no Ollama runs beside a hosted demo, and a visitor must not decide where others' data goes
    return AiPolicy(use_local_model=False, local_only=not settings.cloud_enabled, allow_cloud=settings.cloud_enabled)


class Service:
    def __init__(self, settings: Settings, embedder: Embedder | None = None,
                 local: Provider | None = None, cloud: Provider | None = None):
        self.settings = settings
        self.store = Store(settings.db_path, _demo_policy(settings) if settings.public_demo else None)
        self._embedder = embedder
        self._embedder_lock = threading.Lock()
        self.local = local or OllamaProvider(settings)
        self.cloud = cloud or AnthropicProvider(settings)

    @property
    def embedder(self) -> Embedder:
        with self._embedder_lock:
            if self._embedder is None:
                self._embedder = make_embedder(self.settings.embedder, self.settings.embedding_model)
        return self._embedder

    def provider_status(self) -> dict:
        """Which model providers are reachable, and which the current policy lets analysis use."""
        policy = self.store.policy()
        rows = []
        for provider in (self.local, self.cloud):
            available, detail = provider.health()
            permitted = policy.cloud_permitted if provider.is_cloud else policy.use_local_model
            rows.append({"name": provider.name, "model": provider.model, "cloud": provider.is_cloud,
                         "available": available, "detail": detail, "permitted": permitted})
        return {"providers": rows, "embedder": self.embedder.name}

    def add_runbooks(self, collection: str, files: list[tuple[str, str]]) -> dict:
        self.store.claim()
        collection_id = self.store.ensure_collection(collection)
        documents = [make_document(collection_id, name, text) for name, text in unique_names(files)]
        for document in documents:
            self.store.save_document(document)
        index = Index([c for d in documents for c in chunk_document(d)], self.embedder,
                      self.store.load_embeddings, self.store.save_embeddings)
        self.store.log_activity("runbooks", f"{len(documents)} document(s) indexed into {collection}")
        return {"collection_id": collection_id, "documents": [d.document_id for d in documents],
                "chunks": len(index.chunks), "chunks_embedded": index.embedded}

    def investigate(self, logs: list[tuple[str, str]], collection_ids: list[str], dataset: str,
                    runbooks: list[tuple[str, str]] | None = None, collection: str = "") -> str:
        """Everything is checked before anything, uploaded runbooks included, is stored."""
        known = {c["id"] for c in self.store.collections()}
        if unknown := set(collection_ids) - known:
            raise IngestError(f"unknown runbook collection: {', '.join(sorted(unknown))[:80]}")
        logs = unique_names(logs)
        records = [record for name, text in logs for record in parse_log(name, text)]
        if not records:
            raise IngestError("no log records were found in the upload")
        if len(records) > self.settings.max_log_records:
            raise IngestError(f"more than {self.settings.max_log_records} records; split the upload")
        self.store.claim()
        if runbooks:
            added = self.add_runbooks(collection or "Uploaded runbooks", runbooks)["collection_id"]
            collection_ids = list(dict.fromkeys([*collection_ids, added]))
        policy = self.store.policy()
        result = investigate(records, self.store.documents(collection_ids), self.embedder, policy,
                             self.local if policy.use_local_model else None,
                             self.cloud if policy.cloud_permitted else None,
                             self.store.load_embeddings, self.store.save_embeddings)
        return self.store.save_investigation(result, logs, dataset, collection_ids)

    def reverify(self, run_id: str) -> IncidentReport | None:
        """Re-check a stored report against the runbooks as they are now."""
        report, row = self.store.report(run_id), self.store.investigation(run_id)
        if report is None or row is None:
            return None
        documents = {d.document_id: d for d in self.store.documents(row["collections"])}
        report = verify(report, documents, self.store.records(run_id))
        self.store.save_report(run_id, report)
        self.store.log_activity("verification", f"{run_id}: {report.verification_results.status.value}")
        return report

    def scenarios(self) -> list[dict]:
        root = self.settings.scenarios_dir
        if not root.is_dir():
            return []
        found = []
        for folder in sorted(p for p in root.iterdir() if (p / "expected.json").is_file()):
            readme = folder / "title.txt"
            found.append({"name": folder.name,
                          "title": readme.read_text("utf-8").strip() if readme.is_file() else folder.name,
                          "logs": len(list((folder / "logs").glob("*"))),
                          "runbooks": len(list((folder / "runbooks").glob("*.md")))})
        return found

    def run_scenario(self, name: str) -> str | None:
        # only names that come from our own directory listing are accepted
        match = next((s for s in self.scenarios() if s["name"] == name), None)
        if match is None:
            return None
        folder: Path = self.settings.scenarios_dir / match["name"]
        collection = self.add_runbooks(f"Sample: {match['title']}", read_folder(folder / "runbooks"))
        return self.investigate(read_folder(folder / "logs"), [collection["collection_id"]],
                                f"Sample: {match['title']}")
