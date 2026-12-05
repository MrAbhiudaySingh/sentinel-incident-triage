"""Environment-based configuration. Secrets are read here and never returned by the API."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SENTINEL_", env_file=ROOT / ".env", extra="ignore")

    db_path: Path = ROOT / "data" / "sentinel.db"
    scenarios_dir: Path = ROOT / "benchmarks" / "scenarios"
    frontend_dir: Path = ROOT / "frontend" / "dist"

    # "auto" uses Sentence Transformers only if the model is already on disk.
    embedder: Literal["auto", "hash", "st"] = "auto"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"

    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.1:8b"
    anthropic_model: str = "claude-opus-5-5"
    model_timeout_s: float = 60.0
    model_retries: int = 1

    max_file_bytes: int = 5 * 1024 * 1024
    max_request_bytes: int = 20 * 1024 * 1024
    max_files: int = 20
    max_log_records: int = 100_000
    rate_limit_per_minute: int = 600
    allowed_hosts: str = "localhost,127.0.0.1,testserver"
    allowed_origins: str = (
        "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173,http://127.0.0.1:5173"
    )

    # Shared public demonstration (see docs/DEPLOYMENT.md). The settings below apply only when it is on.
    public_demo: bool = False
    cloud_enabled: bool = False  # the operator's switch for Anthropic; visitors cannot change it
    workspace_ttl_s: int = 3600
    max_sessions: int = 100
    max_session_bytes: int = 40 * 1024 * 1024
    max_total_bytes: int = 200 * 1024 * 1024
    session_grace_s: int = 60  # a workspace used this recently is never evicted
    analyses_per_minute: int = 10
    max_concurrent_analyses: int = 2


def allow_port(settings: Settings, port: int) -> None:
    """Trust the UI's own origin when the server runs on a chosen port."""
    settings.allowed_origins += f",http://127.0.0.1:{port},http://localhost:{port}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
