"""One interface for local (Ollama) and cloud (Anthropic) structured inference."""

import json
import os
import time
from dataclasses import dataclass
from typing import Any, Protocol
from urllib.parse import urlsplit

import httpx

from ..config import Settings


class ProviderError(Exception):
    """Normalised failure. `kind` is safe to show to users; provider bodies are not kept."""

    def __init__(self, kind: str, message: str):
        super().__init__(f"{kind}: {message}")
        self.kind = kind


@dataclass
class Completion:
    data: dict
    input_tokens: int
    output_tokens: int
    latency_ms: int


class Provider(Protocol):
    name: str
    model: str
    is_cloud: bool

    def health(self) -> tuple[bool, str]: ...

    def complete_json(self, system: str, prompt: str, schema: dict) -> Completion: ...


def _load(text: str) -> dict:
    try:
        data = json.loads(text)
    except (json.JSONDecodeError, TypeError, RecursionError):
        raise ProviderError("invalid_output", "model did not return valid JSON") from None
    if not isinstance(data, dict):
        raise ProviderError("invalid_output", "model returned JSON that is not an object")
    return data


NOT_LOCAL = "SENTINEL_OLLAMA_URL must point at this computer"


class OllamaProvider:
    name, is_cloud = "ollama", False

    def __init__(self, settings: Settings, client: httpx.Client | None = None):
        self.model = settings.ollama_model
        self._retries = settings.model_retries
        # prompts reach this provider unredacted, so it must never leave the machine, not even through a proxy
        self._loopback = urlsplit(settings.ollama_url).hostname in ("localhost", "127.0.0.1", "::1")
        self._client = client or httpx.Client(base_url=settings.ollama_url, timeout=settings.model_timeout_s,
                                              follow_redirects=False, trust_env=False)

    def health(self) -> tuple[bool, str]:
        if not self._loopback:
            return False, NOT_LOCAL
        try:
            response = self._client.get("/api/tags", timeout=2.0)
            response.raise_for_status()
            names = {m.get("name", "") for m in response.json().get("models", [])}
        except (httpx.HTTPError, ValueError, AttributeError):
            return False, "Ollama is not reachable"
        if self.model not in names and f"{self.model}:latest" not in names:
            return False, f"model {self.model} is not pulled"
        return True, "ready"

    def complete_json(self, system: str, prompt: str, schema: dict) -> Completion:
        if not self._loopback:
            raise ProviderError("unavailable", NOT_LOCAL)
        body = {"model": self.model, "stream": False, "format": schema,
                "options": {"temperature": 0, "seed": 7},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]}
        started = time.perf_counter()
        for attempt in range(self._retries + 1):
            try:
                response = self._client.post("/api/chat", json=body)
                response.raise_for_status()
                payload = response.json()
                break
            except httpx.TimeoutException:
                error = ProviderError("timeout", "Ollama did not answer in time")
            except httpx.HTTPStatusError as http_error:
                error = ProviderError("http_error", f"Ollama returned {http_error.response.status_code}")
                if http_error.response.status_code < 500:
                    raise error from None
            except (httpx.HTTPError, ValueError):
                error = ProviderError("unavailable", "Ollama is not reachable")
            if attempt == self._retries:
                raise error
            time.sleep(0.5 * (attempt + 1))
        content = (payload.get("message") or {}).get("content", "")
        return Completion(_load(content), int(payload.get("prompt_eval_count") or 0),
                          int(payload.get("eval_count") or 0), int((time.perf_counter() - started) * 1000))


class AnthropicProvider:
    name, is_cloud = "anthropic", True

    def __init__(self, settings: Settings, client: Any = None) -> None:
        # client: an anthropic.Anthropic, or a stand-in with the same call in tests
        self.model = settings.anthropic_model
        self._settings = settings
        self._client = client

    def health(self) -> tuple[bool, str]:
        # no billable call: only report whether credentials are configured
        if self._client or os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
            return True, "credentials configured (not verified)"
        return False, "ANTHROPIC_API_KEY is not set"

    def complete_json(self, system: str, prompt: str, schema: dict) -> Completion:
        try:
            import anthropic
        except ImportError:
            raise ProviderError("unavailable", "the anthropic package is not installed") from None
        client = self._client or anthropic.Anthropic(timeout=self._settings.model_timeout_s,
                                                     max_retries=self._settings.model_retries)
        started = time.perf_counter()
        try:
            response = client.beta.messages.create(
                model=self.model,
                max_tokens=8000,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": "medium",
                               "format": {"type": "json_schema", "schema": anthropic.transform_schema(schema)}},
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
        except anthropic.APITimeoutError:
            raise ProviderError("timeout", "Anthropic did not answer in time") from None
        except anthropic.AuthenticationError:
            raise ProviderError("auth", "Anthropic rejected the credentials") from None
        except anthropic.RateLimitError:
            raise ProviderError("rate_limited", "Anthropic rate limit reached") from None
        except anthropic.APIStatusError as error:
            raise ProviderError("http_error", f"Anthropic returned {error.status_code}") from None
        except anthropic.APIConnectionError:
            raise ProviderError("unavailable", "Anthropic is not reachable") from None
        except anthropic.AnthropicError:
            raise ProviderError("unavailable", "Anthropic client is not configured") from None
        if response.stop_reason in ("refusal", "max_tokens"):
            raise ProviderError("invalid_output", f"model stopped early: {response.stop_reason}")
        text = "".join(getattr(block, "text", "") for block in response.content if block.type == "text")
        return Completion(_load(text), response.usage.input_tokens, response.usage.output_tokens,
                          int((time.perf_counter() - started) * 1000))
