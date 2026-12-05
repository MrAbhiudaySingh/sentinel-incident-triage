"""Providers are exercised against fake transports; no live model is needed or contacted."""

import json
from types import SimpleNamespace

import anthropic
import httpx
import pytest

from sentinel.ai.providers import AnthropicProvider, Completion, OllamaProvider, ProviderError
from sentinel.ai.redact import redact
from sentinel.ai.router import AiPolicy, Complexity, route
from sentinel.analysis import investigate
from sentinel.config import Settings
from sentinel.retrieval.index import HashEmbedder


class Fake:
    def __init__(self, name, cloud, answer=None, error=None, up=True):
        self.name, self.is_cloud, self.model = name, cloud, f"{name}-model"
        self.answer, self.error, self.up, self.prompts = answer, error, up, []

    def health(self):
        return self.up, "ready" if self.up else "down"

    def complete_json(self, system, prompt, schema):
        self.prompts.append(prompt)
        if self.error:
            raise self.error
        return Completion(self.answer, 10, 5, 1)


GOOD = {"selected_hypothesis_id": "hyp_1", "explanation": "The pool shrank after a deployment.",
        "supporting_evidence_ids": ["ev_01"], "missing_evidence": [], "priority_step_ids": []}
EASY = Complexity(services=2, margin=3.0, prompt_chars=100)
CLOUD = AiPolicy(local_only=False, allow_cloud=True)


def with_models(pool, local=None, cloud=None, policy=None):
    records, documents, _ = pool
    return investigate(records, documents, HashEmbedder(), policy or AiPolicy(), local, cloud).report


def test_valid_model_answer_is_used(pool):
    report = with_models(pool, local=Fake("ollama", False, GOOD))
    assert report.analysis.provider == "ollama"
    assert report.probable_root_cause.explanation_source == "model"
    assert report.verification_results.status == "verified"
    assert report.remediation_checklist == pool[2].report.remediation_checklist


@pytest.mark.parametrize("patch", [
    {"supporting_evidence_ids": ["ev_999"]},
    {"selected_hypothesis_id": "hyp_77"},
    {"priority_step_ids": ["step_invented"]},
    {"explanation": "Run `kubectl delete namespace prod` now."},
    {"supporting_evidence_ids": []},
    {"extra_field": True},
])
def test_ungrounded_model_output_falls_back_to_rules(pool, patch):
    report = with_models(pool, local=Fake("ollama", False, {**GOOD, **patch}))
    assert report.analysis.provider == "rules"
    assert report.probable_root_cause.service == "orders-api"
    assert any("output was not used" in line for line in report.investigation_limitations)


def test_local_failure_and_cloud_failure_still_produce_a_report(pool):
    down = Fake("ollama", False, error=ProviderError("timeout", "slow"))
    broken = Fake("anthropic", True, error=ProviderError("http_error", "500"))
    report = with_models(pool, down, broken, CLOUD)
    assert report.analysis.provider == "rules" and len(down.prompts) == len(broken.prompts) == 1


def test_default_policy_never_calls_the_cloud(pool):
    cloud = Fake("anthropic", True, GOOD)
    with_models(pool, cloud=cloud)
    assert cloud.prompts == []


def test_routing_reasons():
    local, cloud = Fake("ollama", False), Fake("anthropic", True)
    assert route(CLOUD, EASY, local, cloud)[0][0] is local
    hard = route(CLOUD, Complexity(6, 0.1, 100), local, cloud)
    assert hard[0][0] is cloud and "6 services" in hard[0][1]
    assert route(CLOUD, EASY, Fake("ollama", False, up=False), cloud)[0][0] is cloud
    assert [p for p, _ in route(AiPolicy(), EASY, local, cloud)] == [local]
    assert route(AiPolicy(), EASY, None, cloud) == []


def test_cloud_prompts_are_redacted(pool):
    from sentinel.ai.reasoning import ask
    cloud = Fake("anthropic", True, GOOD)
    _, counts = ask(cloud, "user bob@example.com password=hunter22 from 10.1.2.3 Authorization: Bearer abcdefghijkl")
    sent = cloud.prompts[0]
    for secret in ("bob@example.com", "hunter22", "10.1.2.3", "abcdefghijkl"):
        assert secret not in sent
    assert sum(counts.values()) >= 4


def test_redaction_of_connection_strings():
    assert "s3cret" not in redact("postgres://admin:s3cret@db:5432/app")[0]


def ollama(handler, settings):
    return OllamaProvider(settings, httpx.Client(base_url="http://ollama", transport=httpx.MockTransport(handler)))


def test_ollama_structured_response(settings):
    def handler(request):
        assert json.loads(request.content)["options"]["temperature"] == 0
        return httpx.Response(200, json={"message": {"content": '{"a": 1}'}, "prompt_eval_count": 3, "eval_count": 2})
    done = ollama(handler, settings).complete_json("s", "p", {})
    assert done.data == {"a": 1} and done.input_tokens == 3


@pytest.mark.parametrize("response,kind", [
    (httpx.Response(200, json={"message": {"content": "not json"}}), "invalid_output"),
    (httpx.Response(404), "http_error"),
    (httpx.Response(500), "http_error"),
])
def test_ollama_errors_are_normalised(settings, response, kind):
    with pytest.raises(ProviderError) as error:
        ollama(lambda _: response, settings).complete_json("s", "p", {})
    assert error.value.kind == kind


def test_anthropic_request_shape(settings):
    seen = {}

    def create(**kwargs):
        seen.update(kwargs)
        return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text='{"a": 1}')],
                               usage=SimpleNamespace(input_tokens=4, output_tokens=2))

    client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)))
    done = AnthropicProvider(settings, client).complete_json(
        "s", "p", {"type": "object", "properties": {"a": {"type": "integer"}}, "required": ["a"]})
    assert done.data == {"a": 1}
    assert seen["model"] == "claude-opus-5-5" and seen["output_config"]["format"]["type"] == "json_schema"
    assert "temperature" not in seen


def test_anthropic_refusal_and_connection_errors(settings):
    def refusal(**_):
        return SimpleNamespace(stop_reason="refusal", content=[], usage=None)

    def offline(**_):
        raise anthropic.APIConnectionError(request=None)

    for create, kind in ((refusal, "invalid_output"), (offline, "unavailable")):
        client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)))
        with pytest.raises(ProviderError) as error:
            AnthropicProvider(settings, client).complete_json("s", "p", {"type": "object", "properties": {}})
        assert error.value.kind == kind


@pytest.mark.parametrize("url", ["http://models.example.com:11434", "http://10.0.0.5:11434", "http://127.0.0.1.example.com"])
def test_local_model_must_be_on_this_machine(url):
    contacted = []
    transport = httpx.MockTransport(lambda r: contacted.append(r) or httpx.Response(200))
    client = httpx.Client(base_url=url, transport=transport)
    provider = OllamaProvider(Settings(ollama_url=url), client)
    assert provider.health() == (False, "SENTINEL_OLLAMA_URL must point at this computer")
    with pytest.raises(ProviderError):
        provider.complete_json("s", "p", {})
    assert not contacted


def test_local_model_traffic_ignores_proxy_variables(monkeypatch):
    monkeypatch.setenv("HTTP_PROXY", "http://203.0.113.9:3128")
    assert not OllamaProvider(Settings())._client._mounts
