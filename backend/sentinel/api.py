"""HTTP routes and upload handling. Request policy lives in `guard`, behaviour in `service`."""

import threading
from collections.abc import Callable
from typing import Annotated, TypeVar

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .ai.router import AiPolicy
from .analytics import summarise
from .config import Settings, get_settings
from .demo import LOST, lost, shorten
from .guard import install_guard
from .ingest import LOG_EXTENSIONS, RUNBOOK_EXTENSIONS, IngestError, decode
from .schemas import IncidentReport, Workflow
from .service import Service

BUSY_RETRY_S = 10
T = TypeVar("T")


class WorkflowUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    workflow: Workflow


# the score counts every route closure inside this factory, not one path through it
def create_app(settings: Settings | None = None, service: Service | None = None) -> FastAPI:  # noqa: C901
    settings = settings or get_settings()
    service = service or Service(settings)
    store = service.store
    app = FastAPI(title="SENTINEL", version=__version__, docs_url=None, redoc_url=None,
                  openapi_url="/api/openapi.json")
    demo = settings.public_demo
    slots = threading.Semaphore(settings.max_concurrent_analyses) if demo else None
    install_guard(app, settings)
    # added last so that it runs first: a foreign Host is refused before anything else looks at the request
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

    async def analyse(work: Callable[[], T]) -> T:
        """Run analysis off the event loop; a hosted demo takes only a few at once."""
        if slots and not slots.acquire(blocking=False):
            raise HTTPException(503, "The demonstration is busy. Try again in a few seconds.",
                                {"Retry-After": str(BUSY_RETRY_S)})
        try:
            return await run_in_threadpool(work)
        finally:
            if slots:
                slots.release()

    def found(value: T | None, what: str) -> T:
        """The value, or a 404. `False` is what a delete or update returns when nothing matched."""
        if value is None or value is False:
            raise HTTPException(404, f"{what} was not found." + (f" {LOST}" if lost.get() else ""))
        return value

    def created(run_id: str) -> dict:
        """A hosted demo's next request may reach a server without this result, so send it back now."""
        return {"id": run_id} | ({"investigation": store.investigation(run_id)} if demo else {})

    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": __version__}

    @app.get("/api/providers")
    def providers():
        return service.provider_status()

    @app.get("/api/settings")
    def read_settings() -> AiPolicy:
        return store.policy()

    @app.put("/api/settings")
    def write_settings(policy: AiPolicy) -> AiPolicy:
        if demo:
            raise HTTPException(403, "Settings are fixed in the public demo.")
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
        return [{k: v for k, v in row.items() if k != "content"} for row in store.document_rows()]

    @app.get("/api/documents/{document_id}")
    def document(document_id: str):
        return found(next(iter(store.document_rows(document_id)), None), "Document")

    @app.delete("/api/documents/{document_id}", status_code=204)
    def delete_document(document_id: str):
        found(store.delete_document(document_id), "Document")
        return Response(status_code=204)

    @app.post("/api/runbooks", status_code=201)
    async def upload_runbooks(collection: Annotated[str, Form(min_length=1, max_length=80)],
                              files: Annotated[list[UploadFile], File()]):
        documents = await read(files, RUNBOOK_EXTENSIONS)
        return await analyse(lambda: service.add_runbooks(collection.strip() or "Runbooks", documents))

    @app.get("/api/scenarios")
    def scenarios():
        return service.scenarios()

    @app.post("/api/scenarios/{name}/investigate", status_code=201)
    async def run_scenario(name: str):
        def work():
            run_id = service.run_scenario(name)
            return None if run_id is None else created(run_id)

        return found(await analyse(work), "Sample incident")

    @app.post("/api/investigations", status_code=201)
    async def create_investigation(
            logs: Annotated[list[UploadFile], File()],
            runbooks: Annotated[list[UploadFile] | None, File()] = None,
            collection_ids: Annotated[list[str] | None, Form()] = None,
            collection: Annotated[str, Form(max_length=80)] = "",
            name: Annotated[str, Form(max_length=120)] = ""):
        log_files = await read(logs, LOG_EXTENSIONS)
        selected = list(collection_ids or [])
        documents = await read(runbooks, RUNBOOK_EXTENSIONS) if runbooks else []
        dataset = name.strip() or ", ".join(n for n, _ in log_files)[:120]

        def work():
            return created(service.investigate(log_files, list(dict.fromkeys(selected)), dataset,
                                               documents, collection.strip()))

        try:
            return await analyse(work)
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
        page = store.search_logs(run_id, query=q, levels=level, service=service_name, category=category, group=group,
                                 record=record, start=start, end=end, offset=offset, limit=limit)
        return shorten(page) if demo else page

    @app.get("/api/investigations/{run_id}/facets")
    def facets(run_id: str):
        found(store.investigation(run_id), "Investigation")
        return store.log_facets(run_id)

    @app.get("/api/analytics")
    def analytics():
        return summarise(store.investigations()) | {
            "runbooks": store.document_count(),
            "recent_activity": store.activity(),
            "public_demo": demo,
            "workspace_reset": lost.get(),
            "upload_limits": {"files": settings.max_files, "file_bytes": settings.max_file_bytes,
                              "request_bytes": settings.max_request_bytes},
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
