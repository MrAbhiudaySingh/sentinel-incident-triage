"""The optional model pass. A model may re-select among the rules' hypotheses and explain; it never adds one."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal, NotRequired, TypedDict

from .ai.providers import Provider, ProviderError
from .ai.reasoning import Draft, ask, build_prompt, validate
from .ai.router import AiPolicy, Complexity, route
from .correlation import MIN_SCORE, Candidate
from .retrieval.steps import Step
from .schemas import Analysis, Evidence


class ModelCall(TypedDict):
    provider: str
    model: str
    ok: bool
    error: NotRequired[str]
    input_tokens: NotRequired[int]
    output_tokens: NotRequired[int]
    latency_ms: NotRequired[int]
    redactions: NotRequired[int]


@dataclass
class Case:
    """What the rules established, which is all a model is allowed to choose from."""

    candidates: list[Candidate]  # the ones offered to the model, best first
    candidate_evidence: list[list[str]]
    evidence: list[Evidence]
    margin: float
    services: int
    find_steps: Callable[[Candidate], tuple[list[Step], list[str]]]


@dataclass
class Decision:
    """The cause to report and where its explanation came from. Starts as the rules' own answer."""

    chosen: Candidate | None
    steps: list[Step]
    analysis: Analysis = field(
        default_factory=lambda: Analysis(provider="rules", model=None, routing_reason="deterministic rules engine"))
    explanation: str | None = None
    source: Literal["rules", "model"] = "rules"
    priority: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    limitations: list[str] = field(default_factory=list)
    calls: list[ModelCall] = field(default_factory=list)


def consult(case: Case, decision: Decision, top: Candidate | None, policy: AiPolicy,
            local: Provider | None, cloud: Provider | None) -> Decision:
    """Ask the permitted providers in routing order and apply the first answer that is fully grounded."""
    hypotheses = [{"id": f"hyp_{i + 1}", "service": c.group.service, "type": c.failure.label,
                   "evidence_ids": case.candidate_evidence[i], "score_factors": c.factors}
                  for i, c in enumerate(case.candidates)]
    prompt = build_prompt(hypotheses,
                          [{"id": e.evidence_id, "text": e.excerpt, "note": e.note} for e in case.evidence],
                          [{"id": s.step_id, "text": s.description} for s in decision.steps])
    plan = route(policy, Complexity(case.services, case.margin, len(prompt)), local, cloud)
    if not plan:
        decision.analysis.routing_reason = "no model available or permitted; deterministic rules engine used"
    offered = ({f"hyp_{i + 1}" for i in range(len(case.candidates))},
               {e.evidence_id for e in case.evidence}, {s.step_id for s in decision.steps})
    failures: list[str] = []
    for provider, reason in plan:
        try:
            draft = _request(provider, prompt, offered, decision.calls)
        except ProviderError as error:
            decision.calls.append({"provider": provider.name, "model": provider.model, "ok": False,
                                   "error": error.kind})
            failures.append(f"{provider.name} output was not used ({error})")
            continue
        decision.analysis = Analysis(provider=provider.name, model=provider.model, routing_reason=reason)
        _apply(draft, case, top, decision)
        break
    decision.limitations += failures
    return decision


def _request(provider: Provider, prompt: str, offered: tuple[set[str], set[str], set[str]],
             calls: list[ModelCall]) -> Draft:
    completion, redactions = ask(provider, prompt)
    # recorded before validation: an answer that is then refused was still sent and paid for
    calls.append({"provider": provider.name, "model": provider.model, "ok": True,
                  "input_tokens": completion.input_tokens, "output_tokens": completion.output_tokens,
                  "latency_ms": completion.latency_ms, "redactions": sum(redactions.values())})
    return validate(completion.data, *offered)


def _apply(draft: Draft, case: Case, top: Candidate | None, decision: Decision) -> None:
    decision.missing, decision.priority = draft.missing_evidence, draft.priority_step_ids
    if draft.selected_hypothesis_id == "inconclusive":
        decision.chosen = None
        decision.limitations.append("The model judged the evidence insufficient.")
        return
    picked = case.candidates[int(draft.selected_hypothesis_id.split("_")[1]) - 1]
    # the model cannot promote a hypothesis the rules consider unsupported
    if picked.score < MIN_SCORE:
        decision.limitations.append("The model chose a hypothesis below the evidence threshold; it was ignored.")
        return
    if picked is not top:
        decision.steps, excluded = case.find_steps(picked)
        decision.limitations += [note for note in excluded if note not in decision.limitations]
        decision.limitations.append("The model preferred a different hypothesis than the rules ranking.")
    decision.chosen, decision.explanation, decision.source = picked, draft.explanation, "model"
