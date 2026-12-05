"""Storage for the shared public demonstration: one expiring SQLite workspace per browser.

This keeps visitors apart. It is not authentication: whoever holds a workspace cookie holds the workspace.
Nothing here is durable; a restarted or replaced instance starts empty.
"""

import os
import re
import secrets
import sqlite3
import time
from contextlib import closing, suppress
from contextvars import ContextVar
from pathlib import Path

from .config import Settings
from .storage import SCHEMA

COOKIE = "sentinel_workspace"
SAVED = "sentinel_saved"  # set once this browser has something stored
LOST = "Demo storage is temporary, and the server that answered does not have your earlier results. " \
       "Reload the page, or run the investigation again."
# true while serving a browser that stored something this instance does not have
lost: ContextVar[bool] = ContextVar("sentinel_lost", default=False)
TOKEN = re.compile(r"[A-Za-z0-9_-]{32}")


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

    def token(self, offered: str | None) -> str:
        # only this exact shape ever becomes part of a filename
        return offered if offered and TOKEN.fullmatch(offered) else secrets.token_urlsafe(24)

    def size(self, token: str) -> int:
        path = self.root / f"{token}.db"
        return path.stat().st_size if path.is_file() else 0

    def open(self, token: str, writing: bool) -> Path:
        self.sweep()
        path = self.root / f"{token}.db"
        if path.is_file():
            with suppress(OSError):
                os.utime(path)
            return path
        if not writing:
            return self.empty
        if not self.sweep(room=1):
            raise NoRoom
        _create(path)
        return path

    def sweep(self, room: int = 0) -> bool:
        """Delete idle workspaces, then the oldest ones over a cap. False if `room` more cannot fit."""
        now, limits = time.time(), self.settings
        kept = []
        for path, modified, size in self._stored():
            if now - modified > limits.workspace_ttl_s:
                _remove(path)
            else:
                kept.append((path, modified, size))
        kept.sort(key=lambda item: item[1])
        total = sum(size for *_, size in kept)
        while kept and (len(kept) + room > limits.max_sessions or total > limits.max_total_bytes):
            path, modified, size = kept[0]
            if now - modified < limits.session_grace_s:
                return False
            _remove(path)
            kept.pop(0)
            total -= size
        return len(kept) + room <= limits.max_sessions

    def _stored(self):
        for path in self.root.glob("*.db"):
            if TOKEN.fullmatch(path.stem):
                with suppress(OSError):
                    status = path.stat()
                    yield path, status.st_mtime, status.st_size


def _create(path: Path) -> None:
    with closing(sqlite3.connect(path)) as db:
        db.execute("PRAGMA auto_vacuum = FULL")  # deleting an investigation gives its space back
        db.executescript(SCHEMA)


def _remove(path: Path) -> None:
    for name in (path, path.with_name(path.name + "-journal")):
        with suppress(OSError):  # still open elsewhere: the next sweep tries again
            name.unlink(missing_ok=True)
