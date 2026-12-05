"""Vercel's FastAPI entrypoint. Local use stays `python -m sentinel`; see docs/VERCEL.md."""

import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))

# a Vercel deployment is reachable from outside, so it never runs as the unrestricted private install
os.environ["SENTINEL_PUBLIC_DEMO"] = "true"
domains = [os.environ.get(n) for n in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL")]
for name, value in {
    "SENTINEL_ALLOWED_HOSTS": ",".join(["localhost", "127.0.0.1", "*.vercel.app", *filter(None, domains)]),
    # only /tmp is writable, and it belongs to one instance: nothing stored there is durable
    "SENTINEL_DB_PATH": str(Path(tempfile.gettempdir()) / "sentinel" / "sentinel.db"),
    "SENTINEL_EMBEDDER": "hash",
    # Vercel Functions refuse request bodies over 4.5 MB
    "SENTINEL_MAX_REQUEST_BYTES": str(4 * 1024 * 1024),
    "SENTINEL_MAX_FILE_BYTES": str(4 * 1024 * 1024),
    "SENTINEL_MAX_LOG_RECORDS": "50000",
    "SENTINEL_MODEL_TIMEOUT_S": "30",
}.items():
    os.environ.setdefault(name, value)

from sentinel.api import create_app  # noqa: E402

app = create_app()
