"""HTTP layer: validation, limits and security headers. Business logic lives in `service`."""

import logging
import time
from collections import Counter, defaultdict, deque
from typing import Annotated, Literal

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .ai.router import AiPolicy
from .config import Settings, get_settings
from .ingest import LOG_EXTENSIONS, RUNBOOK_EXTENSIONS, IngestError, decode
from .schemas import IncidentReport
from .service import Service

log = logging.getLogger("sentinel.api")

HEADERS = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                               "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}


class WorkflowUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    workflow: Literal["open", "investigating", "mitigated", "resolved"]


def create_app(settings: Settings | None = None, service: Service | None = None) -> FastAPI:
    settings = settings or get_settings()
    service = service or Service(settings)
    store = service.store
    app = FastAPI(title="SENTINEL", version=__version__, docs_url=None, redoc_url=None,
                  openapi_url="/api/openapi.json")
    origins = {o.strip() for o in settings.allowed_origins.split(",")}
    hits: dict[str, deque] = defaultdict(deque)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        def refuse(status: int, message: str):
            return JSONResponse({"detail": message}, status, headers=HEADERS)

        if request.url.path.startswith("/api"):
            window = hits[request.client.host if request.client else "?"]
            moment = time.monotonic()
            while window and moment - window[0] > 60:
                window.popleft()
            if len(window) >= settings.rate_limit_per_minute:
                return refuse(429, "Too many requests. Wait a minute and try again.")
            window.append(moment)
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            # blocks cross-site form posts against a localhost service
            origin = request.headers.get("origin")
            if origin and origin not in origins:
                return refuse(403, "Cross-origin request refused.")
            length = request.headers.get("content-length")
            if request.headers.get("transfer-encoding") or (length and not length.isdigit()):
                return refuse(411, "A Content-Length header is required.")
            if int(length or 0) > settings.max_request_bytes:
                return refuse(413, f"Upload is larger than {settings.max_request_bytes // 1024 // 1024} MB.")
        try:
            response = await call_next(request)
        except Exception:
            log.exception("unhandled error on %s %s", request.method, request.url.path)
            return refuse(500, "Something went wrong on the server. Check the server log.")
        response.headers.update(HEADERS)
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[h.strip() for h in settings.allowed_hosts.split(",")])

    async def read(files: list[UploadFile], extensions: tuple[str, ...]) -> list[tuple[str, str]]:
        if len(files) > settings.max_files:
            raise HTTPException(422, f"Upload at most {settings.max_files} files at once.")
        result, errors = [], []
        for upload in files:
            data = await upload.read(settings.max_file_bytes + 1)
            try:
                result.append(decode(upload.filename or "file", data, extensions, settings.max_file_bytes))
            except IngestError as error:
                errors.append(str(error))
        if errors:
            raise HTTPException(422, " ".join(errors))
        return result

    def found(value, what: str):
        if value is None or value is False:
            raise HTTPException(404, f"{what} was not found.")
        return value

    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": __version__}

    @app.get("/api/providers")
    def providers():
        policy = store.policy()
        rows = []
        for provider in (service.local, service.cloud):
            ok, detail = provider.health()
            permitted = policy.use_local_model if not provider.is_cloud else policy.cloud_permitted
            rows.append({"name": provider.name, "model": provider.model, "cloud": provider.is_cloud,
                         "available": ok, "detail": detail, "permitted": permitted})
        return {"providers": rows, "embedder": service.embedder.name}

    @app.get("/api/settings")
    def read_settings() -> AiPolicy:
        return store.policy()

    @app.put("/api/settings")
    def write_settings(policy: AiPolicy) -> AiPolicy:
        store.save_policy(policy)
        store.log_activity("settings", f"cloud sharing {'allowed' if policy.cloud_permitted else 'blocked'}")
        return policy

    @app.get("/api/schema/incident-report")
    def report_schema():
        return IncidentReport.model_json_schema()

    @app.get("/api/collections")
    def collections():
        return store.collections()

    @app.delete("/api/collections/{collection_id}", status_code=204)
    def delete_collection(collection_id: str):
        found(store.delete_collection(collection_id), "Collection")
        return Response(status_code=204)

    @app.get("/api/documents")
    def documents():
        rows = store.document_rows()
        for row in rows:
            content = row.pop("content")
            title = next((l.lstrip("# ").strip() for l in content.split("\n") if l.startswith("#")), row["path"])
            row.update(title=title, lines=content.count("\n") + 1)
        return rows

    @app.get("/api/documents/{document_id}")
    def document(document_id: str):
        return found(next((r for r in store.document_rows() if r["id"] == document_id), None), "Document")

    @app.delete("/api/documents/{document_id}", status_code=204)
    def delete_document(document_id: str):
        found(store.delete_document(document_id), "Document")
        return Response(status_code=204)

    @app.post("/api/runbooks", status_code=201)
    async def upload_runbooks(collection: Annotated[str, Form(min_length=1, max_length=80)],
                              files: Annotated[list[UploadFile], File()]):
        return service.add_runbooks(collection.strip() or "Runbooks", await read(files, RUNBOOK_EXTENSIONS))

    @app.get("/api/scenarios")
    def scenarios():
        return service.scenarios()

    @app.post("/api/scenarios/{name}/investigate", status_code=201)
    def run_scenario(name: str):
        return {"id": found(service.run_scenario(name), "Sample incident")}

    @app.post("/api/investigations", status_code=201)
    async def create_investigation(
            logs: Annotated[list[UploadFile], File()],
            runbooks: Annotated[list[UploadFile] | None, File()] = None,
            collection_ids: Annotated[list[str] | None, Form()] = None,
            collection: Annotated[str, Form(max_length=80)] = "",
            name: Annotated[str, Form(max_length=120)] = ""):
        log_files = await read(logs, LOG_EXTENSIONS)
        selected = list(collection_ids or [])
        try:
            if runbooks:
                added = service.add_runbooks(collection.strip() or "Uploaded runbooks",
                                             await read(runbooks, RUNBOOK_EXTENSIONS))
                selected.append(added["collection_id"])
            dataset = name.strip() or ", ".join(n for n, _ in log_files)[:120]
            return {"id": service.investigate(log_files, list(dict.fromkeys(selected)), dataset)}
        except IngestError as error:
            raise HTTPException(422, str(error)) from None

    @app.get("/api/investigations")
    def investigations():
        return store.investigations()

    @app.get("/api/investigations/{run_id}")
    def investigation(run_id: str):
        return found(store.investigation(run_id), "Investigation")

    @app.get("/api/investigations/{run_id}/report.json")
    def report(run_id: str) -> IncidentReport:
        return found(store.report(run_id), "Investigation")

    @app.post("/api/investigations/{run_id}/verify")
    def reverify(run_id: str) -> IncidentReport:
        return found(service.reverify(run_id), "Investigation")

    @app.patch("/api/investigations/{run_id}")
    def update(run_id: str, change: WorkflowUpdate):
        found(store.set_workflow(run_id, change.workflow), "Investigation")
        return {"id": run_id, "workflow": change.workflow}

    @app.delete("/api/investigations/{run_id}", status_code=204)
    def delete(run_id: str):
        found(store.delete_investigation(run_id), "Investigation")
        return Response(status_code=204)

    @app.get("/api/investigations/{run_id}/logs")
    def logs(run_id: str,
             q: Annotated[str, Query(max_length=200)] = "",
             level: Annotated[list[str] | None, Query(max_length=5)] = None,
             service_name: Annotated[str, Query(alias="service", max_length=64)] = "",
             category: Annotated[str, Query(max_length=16)] = "",
             group: Annotated[str, Query(max_length=20)] = "",
             record: Annotated[str, Query(max_length=160)] = "",
             start: Annotated[str, Query(max_length=30)] = "",
             end: Annotated[str, Query(max_length=30)] = "",
             offset: Annotated[int, Query(ge=0)] = 0,
             limit: Annotated[int, Query(ge=1, le=500)] = 100):
        found(store.investigation(run_id), "Investigation")
        return store.search_logs(run_id, query=q, levels=level, service=service_name, category=category, group=group,
                                 record=record, start=start, end=end, offset=offset, limit=limit)

    @app.get("/api/investigations/{run_id}/facets")
    def facets(run_id: str):
        found(store.investigation(run_id), "Investigation")
        return store.log_facets(run_id)

    @app.get("/api/analytics")
    def analytics():
        rows = store.investigations()
        count = lambda key: dict(Counter(r[key] for r in rows if r[key]))  # noqa: E731
        services = Counter(s for r in rows for s in r["services"])
        totals = Counter()
        for row in rows:
            totals.update({k: row["noise"][k] for k in ("total_records", "noise_records", "signal_records")})
        days = Counter(r["created_at"][:10] for r in rows)
        return {
            "investigations": len(rows),
            "active": sum(r["workflow"] in ("open", "investigating") for r in rows),
            "severity": count("severity"), "outcome": count("outcome"), "verification": count("verification"),
            "root_categories": count("root_category"), "workflow": count("workflow"),
            "services": [{"name": n, "incidents": c} for n, c in services.most_common(8)],
            "activity_by_day": [{"day": d, "investigations": days[d]} for d in sorted(days)[-30:]],
            "records": {k: totals.get(k, 0) for k in ("total_records", "noise_records", "signal_records")},
            "median_duration_ms": sorted(r["duration_ms"] for r in rows)[len(rows) // 2] if rows else 0,
            "runbooks": len(store.document_rows()),
            "recent_activity": store.activity(),
        }

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str):
        root = settings.frontend_dir.resolve()
        if path.startswith("api/"):
            raise HTTPException(404, "Unknown API route.")
        target = (root / path).resolve()
        if path and target.is_file() and target.is_relative_to(root):
            return FileResponse(target)
        index = root / "index.html"
        if index.is_file():
            return FileResponse(index)
        return JSONResponse({"detail": "Frontend is not built. Run: npm --prefix frontend run build"}, 404)

    return app
