"""SQLite persistence. All values are bound parameters."""

import json
import sqlite3
import uuid
from collections.abc import Callable
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from .ai.router import AiPolicy
from .analysis import Result
from .logs.parser import Record
from .retrieval.markdown import Document, title_of
from .schemas import IncidentReport, LogLevel, Workflow

SCHEMA = """
CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  path TEXT NOT NULL, content TEXT NOT NULL, sha256 TEXT NOT NULL, indexed_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS embeddings (
  embedder TEXT NOT NULL, sha TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (embedder, sha));
CREATE TABLE IF NOT EXISTS investigations (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL, title TEXT NOT NULL, dataset TEXT NOT NULL, created_at TEXT NOT NULL,
  workflow TEXT NOT NULL, severity TEXT NOT NULL, outcome TEXT NOT NULL, verification TEXT NOT NULL,
  collections TEXT NOT NULL, report TEXT NOT NULL, relations TEXT NOT NULL, metrics TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS log_files (
  run_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE, name TEXT NOT NULL, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS log_records (
  run_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE, seq INTEGER NOT NULL, record_id TEXT NOT NULL,
  file TEXT NOT NULL, line_start INTEGER NOT NULL, line_end INTEGER NOT NULL, ts TEXT, level TEXT NOT NULL,
  service TEXT NOT NULL, message TEXT NOT NULL, raw TEXT NOT NULL, stack TEXT, trace_id TEXT,
  group_id TEXT NOT NULL, category TEXT NOT NULL, PRIMARY KEY (run_id, seq));
CREATE INDEX IF NOT EXISTS log_records_ref ON log_records (run_id, record_id);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

# set per request in the public demo, so each visitor reads and writes their own database
workspace: ContextVar[Path | None] = ContextVar("sentinel_workspace", default=None)
# set for requests that may store something in a demo: allocates the visitor's database when first needed
allocate: ContextVar[Callable[[], Path] | None] = ContextVar("sentinel_allocate", default=None)


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _like(term: str) -> str:
    return "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


class Store:
    def __init__(self, path: Path, fixed_policy: AiPolicy | None = None):
        """`fixed_policy` replaces the stored AI settings, for deployments where visitors may not choose."""
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.fixed_policy = fixed_policy
        with self._connect() as db:
            db.executescript(SCHEMA)

    def claim(self) -> None:
        """Call once input is known to be good and before the first write."""
        if make := allocate.get():
            workspace.set(make())

    @contextmanager
    def _connect(self):
        db = sqlite3.connect(workspace.get() or self.path, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def _rows(self, sql: str, args: tuple | list = ()) -> list[dict]:
        with self._connect() as db:
            return [dict(r) for r in db.execute(sql, args).fetchall()]

    def log_activity(self, kind: str, detail: str) -> None:
        with self._connect() as db:
            db.execute("INSERT INTO activity (at, kind, detail) VALUES (?, ?, ?)", (now(), kind, detail[:200]))

    def activity(self, limit: int = 15) -> list[dict]:
        return self._rows("SELECT at, kind, detail FROM activity ORDER BY id DESC LIMIT ?", (limit,))

    # settings
    def policy(self) -> AiPolicy:
        if self.fixed_policy:
            return self.fixed_policy
        rows = self._rows("SELECT value FROM settings WHERE key = 'ai_policy'")
        return AiPolicy.model_validate_json(rows[0]["value"]) if rows else AiPolicy()

    def save_policy(self, policy: AiPolicy) -> None:
        with self._connect() as db:
            db.execute("INSERT OR REPLACE INTO settings VALUES ('ai_policy', ?)", (policy.model_dump_json(),))

    # runbooks
    def ensure_collection(self, name: str) -> str:
        with self._connect() as db:
            db.execute("INSERT OR IGNORE INTO collections VALUES (?, ?, ?)",
                       ("col_" + uuid.uuid4().hex[:12], name, now()))
            return db.execute("SELECT id FROM collections WHERE name = ?", (name,)).fetchone()["id"]

    def collections(self) -> list[dict]:
        return self._rows("SELECT c.id, c.name, c.created_at, COUNT(d.id) AS documents FROM collections c "
                          "LEFT JOIN documents d ON d.collection_id = c.id GROUP BY c.id ORDER BY c.name")

    def delete_collection(self, collection_id: str) -> bool:
        with self._connect() as db:
            return db.execute("DELETE FROM collections WHERE id = ?", (collection_id,)).rowcount > 0

    def save_document(self, document: Document) -> None:
        with self._connect() as db:
            db.execute("INSERT OR REPLACE INTO documents VALUES (?, ?, ?, ?, ?, ?)",
                       (document.document_id, document.collection_id, document.path, document.content,
                        document.sha256, now()))

    def documents(self, collection_ids: list[str] | None = None) -> list[Document]:
        sql, args = "SELECT * FROM documents", []
        if collection_ids is not None:
            sql += f" WHERE collection_id IN ({','.join('?' * len(collection_ids)) or 'NULL'})"
            args = collection_ids
        return [Document(r["id"], r["collection_id"], r["path"], r["content"], r["sha256"])
                for r in self._rows(sql + " ORDER BY path, id", args)]

    def document_rows(self, document_id: str | None = None) -> list[dict]:
        """Stored runbooks as the interface lists them, with title and length derived from the content."""
        where, args = ("WHERE d.id = ? ", (document_id,)) if document_id else ("", ())
        rows = self._rows("SELECT d.id, d.collection_id, c.name AS collection, d.path, d.sha256, d.indexed_at, "
                          "d.content FROM documents d JOIN collections c ON c.id = d.collection_id "
                          f"{where}ORDER BY d.path", args)
        for row in rows:
            row.update(title=title_of(row["content"], row["path"]), lines=row["content"].count("\n") + 1)
        return rows

    def document_count(self) -> int:
        return self._rows("SELECT COUNT(*) AS n FROM documents")[0]["n"]

    def delete_document(self, document_id: str) -> bool:
        with self._connect() as db:
            return db.execute("DELETE FROM documents WHERE id = ?", (document_id,)).rowcount > 0

    # embedding cache (incremental indexing)
    def load_embeddings(self, embedder: str, keys: list[str]) -> dict[str, np.ndarray]:
        found = {}
        for start in range(0, len(keys), 500):
            part = keys[start:start + 500]
            for row in self._rows(f"SELECT sha, vector FROM embeddings WHERE embedder = ? AND sha IN "
                                  f"({','.join('?' * len(part))})", [embedder, *part]):
                found[row["sha"]] = np.frombuffer(row["vector"], dtype="float32")
        return found

    def save_embeddings(self, embedder: str, vectors: dict[str, np.ndarray]) -> None:
        with self._connect() as db:
            db.executemany("INSERT OR REPLACE INTO embeddings VALUES (?, ?, ?)",
                           [(embedder, k, v.astype("float32").tobytes()) for k, v in vectors.items()])

    # investigations
    def save_investigation(self, result: Result, files: list[tuple[str, str]], dataset: str,
                           collections: list[str]) -> str:
        run_id = "run_" + uuid.uuid4().hex[:16]
        report = result.report
        grouped = {r.record_id: g for g in result.groups for r in g.records}
        in_order = sorted(result.records, key=lambda r: (r.timestamp or "~", r.file, r.line_start))
        with self._connect() as db:
            db.execute("INSERT INTO investigations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                run_id, report.incident_id, report.incident_title, dataset[:120], now(), "open",
                report.severity.value, report.status.value, report.verification_results.status.value,
                json.dumps(collections), report.model_dump_json(), json.dumps(result.relations),
                json.dumps(result.metrics)))
            db.executemany("INSERT INTO log_files VALUES (?, ?, ?)", [(run_id, n, c) for n, c in files])
            db.executemany("INSERT INTO log_records VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
                (run_id, seq, r.record_id, r.file, r.line_start, r.line_end, r.timestamp, r.level.value, r.service,
                 r.message, r.raw, r.stack, r.trace_id, grouped[r.record_id].group_id,
                 grouped[r.record_id].category.value)
                for seq, r in enumerate(in_order)])
        self.log_activity("investigation", f"{report.incident_title} ({dataset})")
        return run_id

    def investigations(self) -> list[dict]:
        rows = self._rows("SELECT id, incident_id, title, dataset, created_at, workflow, severity, outcome, "
                          "verification, report, metrics FROM investigations ORDER BY created_at DESC, rowid DESC")
        for row in rows:
            report = json.loads(row.pop("report"))
            metrics = json.loads(row.pop("metrics"))
            row["services"] = [a["name"] for a in report["affected_services"]]
            row["confidence"] = report["confidence"]["score"]
            row["root_category"] = (report["probable_root_cause"] or {}).get("category")
            row["noise"] = report["noise_statistics"]
            row["duration_ms"] = metrics.get("duration_ms", 0)
        return rows

    def investigation(self, run_id: str) -> dict | None:
        rows = self._rows("SELECT * FROM investigations WHERE id = ?", (run_id,))
        if not rows:
            return None
        row = rows[0]
        for key in ("collections", "report", "relations", "metrics"):
            row[key] = json.loads(row[key])
        return row

    def report(self, run_id: str) -> IncidentReport | None:
        rows = self._rows("SELECT report FROM investigations WHERE id = ?", (run_id,))
        return IncidentReport.model_validate_json(rows[0]["report"]) if rows else None

    def save_report(self, run_id: str, report: IncidentReport) -> None:
        with self._connect() as db:
            db.execute("UPDATE investigations SET report = ?, verification = ? WHERE id = ?",
                       (report.model_dump_json(), report.verification_results.status.value, run_id))

    def set_workflow(self, run_id: str, workflow: Workflow) -> bool:
        with self._connect() as db:
            changed = db.execute("UPDATE investigations SET workflow = ? WHERE id = ?", (workflow, run_id)).rowcount
        if changed:
            self.log_activity("status", f"{run_id} marked {workflow}")
        return changed > 0

    def delete_investigation(self, run_id: str) -> bool:
        with self._connect() as db:
            changed = db.execute("DELETE FROM investigations WHERE id = ?", (run_id,)).rowcount
        if changed:
            self.log_activity("deleted", run_id)
        return changed > 0

    def records(self, run_id: str) -> dict[str, Record]:
        return {r["record_id"]: Record(r["record_id"], r["file"], r["line_start"], r["line_end"], r["ts"],
                                       LogLevel(r["level"]), r["service"], r["message"], r["raw"], r["stack"],
                                       r["trace_id"])
                for r in self._rows("SELECT * FROM log_records WHERE run_id = ?", (run_id,))}

    def search_logs(self, run_id: str, *, query: str = "", levels: list[str] | None = None, service: str = "",
                    category: str = "", group: str = "", record: str = "", start: str = "", end: str = "",
                    offset: int = 0, limit: int = 100) -> dict:
        where, args = ["run_id = ?"], [run_id]
        if query:
            where.append("raw LIKE ? ESCAPE '\\'")
            args.append(_like(query))
        if levels:
            where.append(f"level IN ({','.join('?' * len(levels))})")
            args += levels
        for column, value in (("service", service), ("category", category), ("group_id", group)):
            if value:
                where.append(f"{column} = ?")
                args.append(value)
        if start:
            where.append("ts >= ?")
            args.append(start)
        if end:
            where.append("ts <= ?")
            args.append(end)
        clause = " AND ".join(where)
        total = self._rows(f"SELECT COUNT(*) AS n FROM log_records WHERE {clause}", args)[0]["n"]
        if record:
            # jump to the page that contains this record
            position = self._rows(f"SELECT COUNT(*) AS n FROM log_records WHERE {clause} AND seq < "
                                  "(SELECT seq FROM log_records WHERE run_id = ? AND record_id = ?)",
                                  [*args, run_id, record])[0]["n"]
            offset = position // limit * limit
        rows = self._rows(f"SELECT seq, record_id, file, line_start, line_end, ts, level, service, message, raw, "
                          f"stack, group_id, category FROM log_records WHERE {clause} ORDER BY seq LIMIT ? OFFSET ?",
                          [*args, limit, offset])
        return {"total": total, "offset": offset, "limit": limit, "records": rows}

    def log_facets(self, run_id: str) -> dict:
        def counts(column: str) -> dict:
            return {r["k"]: r["n"] for r in self._rows(
                f"SELECT {column} AS k, COUNT(*) AS n FROM log_records WHERE run_id = ? GROUP BY {column}", (run_id,))}

        histogram = self._rows(
            "SELECT substr(ts, 1, 16) AS minute, COUNT(*) AS total, "
            "SUM(level IN ('error','critical')) AS errors, SUM(level = 'warning') AS warnings "
            "FROM log_records WHERE run_id = ? AND ts IS NOT NULL GROUP BY minute ORDER BY minute LIMIT 2000",
            (run_id,))
        groups = self._rows(
            "SELECT group_id, service, level, category, MIN(message) AS message, COUNT(*) AS n, MIN(ts) AS first_seen "
            "FROM log_records WHERE run_id = ? AND category IN ('critical','error','warning','related') "
            "GROUP BY group_id ORDER BY n DESC LIMIT 100", (run_id,))
        return {"levels": counts("level"), "services": counts("service"), "categories": counts("category"),
                "histogram": histogram, "groups": groups}
