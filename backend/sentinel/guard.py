"""Request policy applied before any route: rate limits, write checks, demo workspaces and response headers."""

import logging
import time
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from .config import Settings
from .demo import COOKIE, INSTANCE, SAVED, NoRoom, Visit, Workspaces, lost, servers
from .storage import allocate, workspace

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
# requests that parse, index or analyse uploaded text
HEAVY = ("/api/investigations", "/api/runbooks", "/api/scenarios/")
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
WINDOW_S = 60.0
MAX_TRACKED = 10_000  # past this, clients that have gone quiet are forgotten


class RateLimiter:
    """A sliding one-minute window per kind of request and client, counted in this process only."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def allow(self, kind: str, client: str, limit: int) -> bool:
        moment = time.monotonic()
        if len(self._hits) > MAX_TRACKED:
            for key in [k for k, v in self._hits.items() if not v or moment - v[-1] > WINDOW_S]:
                del self._hits[key]
        window = self._hits[kind, client]
        while window and moment - window[0] > WINDOW_S:
            window.popleft()
        if len(window) >= limit:
            return False  # refused requests are not counted, so a client recovers on its own
        window.append(moment)
        return True


def client_of(request: Request, behind_proxy: bool) -> str:
    # a hosting proxy is the network peer; it appends (or sets) the real client as the last forwarded entry
    forwarded = request.headers.get("x-forwarded-for") if behind_proxy else None
    if forwarded:
        return forwarded.rsplit(",", 1)[-1].strip()[:64]
    return request.client.host if request.client else "?"


def write_refusal(request: Request, settings: Settings, origins: set[str]) -> tuple[int, str] | None:
    """Why a state-changing request must not be processed, if it must not."""
    # blocks cross-site form posts; a hosted demo is reached on a host that is only known at run time
    origin = request.headers.get("origin")
    same_host = bool(settings.public_demo and origin and urlsplit(origin).netloc == request.headers.get("host"))
    if origin and origin not in origins and not same_host:
        return 403, "Cross-origin request refused."
    length = request.headers.get("content-length")
    # the size limit is checked against the declared length, so there has to be a believable one
    if request.headers.get("transfer-encoding") or (length and not length.isdigit()):
        return 411, "A Content-Length header is required."
    if int(length or 0) > settings.max_request_bytes:
        return 413, f"Upload is larger than {settings.max_request_bytes // 1024 // 1024} MB."
    return None


# the score counts the closures that share this app's limiter and workspaces
def install_guard(app: FastAPI, settings: Settings) -> None:  # noqa: C901
    demo = settings.public_demo
    origins = {o.strip() for o in settings.allowed_origins.split(",")}
    limiter = RateLimiter()
    workspaces = Workspaces(settings) if demo else None
    headers = HEADERS | ({"Strict-Transport-Security": "max-age=31536000"} if demo else {})

    def refuse(status: int, message: str) -> JSONResponse:
        return JSONResponse({"detail": message}, status, headers=headers)

    def throttled(request: Request, heavy: bool) -> bool:
        client = client_of(request, demo)
        return not limiter.allow("any", client, settings.rate_limit_per_minute) or \
            (heavy and not limiter.allow("heavy", client, settings.analyses_per_minute))

    def enter_workspace(store: Workspaces, request: Request, heavy: bool) -> Visit | JSONResponse:
        """Point this request at the visitor's own database. Nothing is created here."""
        token = store.token(request.cookies.get(COOKIE))
        if heavy and store.size(token) >= settings.max_session_bytes:
            return refuse(507, "This demo workspace is full. Delete an investigation or runbook first.")
        database = store.open(token)
        workspace.set(database)
        visit = Visit(store, token)
        # only uploads and analyses may create one, so their stricter limit also bounds how fast they appear
        allocate.set(visit.claim if heavy else None)
        held = servers(request.cookies.get(SAVED))
        lost.set(SAVED in request.cookies and (database == store.empty or any(s != INSTANCE for s in held)))
        return visit

    def keep_workspace(store: Workspaces, token: str, request: Request, response: Response) -> None:
        secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
        cookies = {COOKIE: token}
        held = servers(request.cookies.get(SAVED))
        if store.size(token):
            held = [s for s in held if s != INSTANCE] + [INSTANCE]
        if held or SAVED in request.cookies:
            cookies[SAVED] = ".".join(held) or "1"
        for name, value in cookies.items():
            response.set_cookie(name, value, max_age=settings.workspace_ttl_s,
                                httponly=True, samesite="lax", secure=secure)

    @app.middleware("http")
    async def guard(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        path, method = request.url.path, request.method
        api = path.startswith("/api")
        heavy = demo and method == "POST" and path.startswith(HEAVY)
        if api and throttled(request, heavy):
            return refuse(429, "Too many requests. Wait a minute and try again.")
        if method not in SAFE_METHODS and (refusal := write_refusal(request, settings, origins)):
            return refuse(*refusal)
        visit = None
        if workspaces:
            entered = enter_workspace(workspaces, request, heavy)
            if isinstance(entered, JSONResponse):
                return entered
            visit = entered
        failed = True
        try:
            response = await call_next(request)
            failed = response.status_code >= 400
        except NoRoom:
            return refuse(503, "The demonstration is full right now. Try again in a few minutes.")
        except Exception as error:  # the last line of defence: nothing internal reaches the client
            # %r: a decoded path can hold line breaks, which must not start new log lines
            if demo:  # exception messages can quote uploaded text, which stays out of hosted logs
                log.error("unhandled %s on %s %r", type(error).__name__, method, path)
            else:
                log.exception("unhandled error on %s %r", method, path)
            return refuse(500, "Something went wrong on the server. Check the server log.")
        finally:
            if visit:
                visit.close(failed)
        response.headers.update(headers)
        if api:
            response.headers["Cache-Control"] = "no-store"
        if workspaces and visit:
            keep_workspace(workspaces, visit.token, request, response)
        return response
