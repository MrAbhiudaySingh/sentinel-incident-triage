"""`python -m sentinel` serves the API and built frontend on localhost only."""

import argparse
import threading

import uvicorn

from .api import create_app
from .config import allow_port, get_settings
from .service import Service


def main():
    parser = argparse.ArgumentParser(prog="sentinel")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    # no authentication, so the server deliberately has no option to listen beyond this machine
    settings = get_settings()
    allow_port(settings, args.port)
    service = Service(settings)
    # load the embedding model now so the first investigation is not slow
    threading.Thread(target=lambda: service.embedder, daemon=True).start()
    uvicorn.run(create_app(settings, service), host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
