"""Storage for the shared public demonstration: one expiring SQLite workspace per browser.

This keeps visitors apart. It is not authentication: whoever holds a workspace cookie holds the workspace.
Nothing here is durable; a restarted or replaced instance starts empty.
"""

import os
import re
import secrets
import sqlite3
import threading
import time
from collections import Counter
from contextlib import closing, suppress
from contextvars import ContextVar
from pathlib import Path

from .config import Settings
from .storage import SCHEMA

COOKIE = "sentinel_workspace"
SAVED = "sentinel_saved"  # set once this browser has something stored
LOST = "Demo storage is temporary, and the server that answered does not have all your earlier results. " \
       "Reload the page, or run the investigation again."
# true while serving a browser that stored something this instance does not have
lost: ContextVar[bool] = ContextVar("sentinel_lost", default=False)
TOKEN = re.compile(r"[A-Za-z0-9_-]{32}")
INSTANCE = secrets.token_hex(4)  # names this server process in the cookie of whoever stored something here
SERVER = re.compile(r"[0-9a-f]{8}")
SERVERS_REMEMBERED = 8


def servers(cookie: str | None) -> list[str]:
    """The server processes a browser says it has stored results on."""
    return [part for part in (cookie or "").split(".") if SERVER.fullmatch(part)][-SERVERS_REMEMBERED:]


LOG_PAGE_CHARS = 1_000_000  # per text field of a page; three fields stay well under a 4.5 MB response
MIN_FIELD_CHARS = 1_000


def shorten(page: dict) -> dict:
    """Hosting platforms cap response bodies (Vercel at 4.5 MB), and one long trace can pass that."""
    longest = max(MIN_FIELD_CHARS, LOG_PAGE_CHARS // max(len(page["records"]), 1))
    for row in page["records"]:
        for key in ("message", "raw", "stack"):
            if row[key] and len(row[key]) > longest:
                row[key] = row[key][:longest] + " … [shortened in this demo]"
    return page


class NoRoom(Exception):
    pass


class Workspaces:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.root = settings.db_path.parent / "sessions"
        self.root.mkdir(parents=True, exist_ok=True)
        for path, *_ in self._stored():  # an earlier process's uploads do not outlive it
            _remove(path)
        self.empty = self.root.parent / "empty.db"  # what a visitor who has stored nothing reads
        _remove(self.empty)
        _create(self.empty)
        self._lock = threading.Lock()
        self._busy: Counter[Path] = Counter()  # workspaces a request is writing to, which are never evicted

    def token(self, offered: str | None) -> str:
        # only this exact shape ever becomes part of a filename
        return offered if offered and TOKEN.fullmatch(offered) else secrets.token_urlsafe(24)

    def size(self, token: str) -> int:
        path = self.root / f"{token}.db"
        return path.stat().st_size if path.is_file() else 0

    def open(self, token: str) -> Path:
        """The visitor's database, or the empty one. Reading never allocates."""
        with self._lock:
            self._sweep()
            path = self.root / f"{token}.db"
            if not path.is_file():
                return self.empty
            with suppress(OSError):
                os.utime(path)
            return path

    def hold(self, token: str) -> tuple[Path, bool]:
        """The visitor's database, made if need be, and kept until `release`. Also says whether it is new."""
        with self._lock:
            path = self.root / f"{token}.db"
            new = not path.is_file()
            if new:
                if not self._sweep(room=1):
                    raise NoRoom
                _create(path)
            self._busy[path] += 1
            return path, new

    def release(self, path: Path, discard: bool) -> None:
        with self._lock:
            self._busy[path] -= 1
            if self._busy[path] <= 0:
                del self._busy[path]
                if discard:
                    _remove(path)
            with suppress(OSError):
                os.utime(path)

    def _sweep(self, room: int = 0) -> bool:
        """Delete idle workspaces, then the oldest ones over a cap. False if `room` more cannot fit."""
        now, limits = time.time(), self.settings
        kept = []
        for path, modified, size in self._stored():
            if now - modified > limits.workspace_ttl_s and path not in self._busy:
                _remove(path)
            else:
                kept.append((path, modified, size))
        kept.sort(key=lambda item: item[1])
        total = sum(size for *_, size in kept)
        while kept and (len(kept) + room > limits.max_sessions or total > limits.max_total_bytes):
            idle = next((item for item in kept
                         if item[0] not in self._busy and now - item[1] >= limits.session_grace_s), None)
            if idle is None:
                return False
            _remove(idle[0])
            kept.remove(idle)
            total -= idle[2]
        return len(kept) + room <= limits.max_sessions

    def _stored(self):
        for path in self.root.glob("*.db"):
            if TOKEN.fullmatch(path.stem):
                with suppress(OSError):
                    status = path.stat()
                    yield path, status.st_mtime, status.st_size


class Visit:
    """One request's claim on storage. Nothing is allocated until validated input is about to be saved."""

    def __init__(self, store: Workspaces, token: str):
        self.store, self.token = store, token
        self.path: Path | None = None
        self.new = False
        self._lock = threading.Lock()

    def claim(self) -> Path:
        with self._lock:
            if self.path is None:
                self.path, self.new = self.store.hold(self.token)
            return self.path

    def close(self, failed: bool) -> None:
        """A request that fails leaves nothing behind in a workspace it created."""
        if self.path is not None:
            self.store.release(self.path, discard=failed and self.new)
            self.path = None


def _create(path: Path) -> None:
    with closing(sqlite3.connect(path)) as db:
        db.execute("PRAGMA auto_vacuum = FULL")  # deleting an investigation gives its space back
        db.executescript(SCHEMA)


def _remove(path: Path) -> None:
    for name in (path, path.with_name(path.name + "-journal")):
        with suppress(OSError):  # still open elsewhere: the next sweep tries again
            name.unlink(missing_ok=True)
