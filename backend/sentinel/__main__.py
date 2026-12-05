"""`python -m sentinel` serves the API and built frontend: on localhost, unless SENTINEL_PUBLIC_DEMO is on."""

import argparse
import os
import threading

import uvicorn

from .api import create_app
from .config import Settings, allow_port, get_settings
from .service import Service


def server_options(settings: Settings, port: int | None) -> dict:
    if not settings.public_demo:
        # no authentication, so a private install deliberately cannot listen beyond this machine
        return {"host": "127.0.0.1", "port": port or 8000}
    # a container platform names the port in PORT; access logs would record log search terms
    return {"host": "0.0.0.0", "port": port or int(os.environ.get("PORT") or 8080), "access_log": False,
            "server_header": False, "timeout_graceful_shutdown": 8}


def main():
    parser = argparse.ArgumentParser(prog="sentinel")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    settings = get_settings()
    options = server_options(settings, args.port)
    allow_port(settings, options["port"])
    service = Service(settings)
    # load the embedding model now so the first investigation is not slow
    threading.Thread(target=lambda: service.embedder, daemon=True).start()
    uvicorn.run(create_app(settings, service), **options)


if __name__ == "__main__":
    main()
