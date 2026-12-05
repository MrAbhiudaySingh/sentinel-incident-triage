"""Explainable routing from measurable inputs. Model-reported confidence is never consulted."""

from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, Field

from .providers import Provider


class AiPolicy(BaseModel):
    """User-controlled data sharing policy. The default sends nothing anywhere but this machine."""

    model_config = ConfigDict(extra="forbid")

    use_local_model: bool = True
    local_only: bool = True
    allow_cloud: bool = False
    complexity_services: int = Field(4, ge=2, le=50)
    ambiguity_margin: float = Field(0.5, ge=0, le=10)
    max_local_prompt_chars: int = Field(24_000, ge=2_000, le=200_000)

    @property
    def cloud_permitted(self) -> bool:
        return self.allow_cloud and not self.local_only


@dataclass(frozen=True)
class Complexity:
    services: int
    margin: float  # score gap between the two best hypotheses
    prompt_chars: int


def route(policy: AiPolicy, complexity: Complexity, local: Provider | None, cloud: Provider | None) \
        -> list[tuple[Provider, str]]:
    """Providers to try in order, each with the reason. An empty list means rules only."""
    usable_local = local if local and policy.use_local_model and local.health()[0] else None
    usable_cloud = cloud if cloud and policy.cloud_permitted and cloud.health()[0] else None
    hard = []
    if complexity.services >= policy.complexity_services:
        hard.append(f"{complexity.services} services involved")
    if complexity.margin < policy.ambiguity_margin:
        hard.append(f"top hypotheses are only {complexity.margin:.2f} apart")
    if complexity.prompt_chars > policy.max_local_prompt_chars:
        hard.append("evidence is too large for the local model")

    plan: list[tuple[Provider, str]] = []
    if usable_local and usable_cloud:
        if hard:
            plan = [(usable_cloud, "cloud first: " + "; ".join(hard)),
                    (usable_local, "local fallback after cloud failure")]
        else:
            plan = [(usable_local, "local first: routine complexity"),
                    (usable_cloud, "cloud fallback after local failure")]
    elif usable_local:
        plan = [(usable_local, "local model: cloud not permitted or not configured")]
    elif usable_cloud:
        plan = [(usable_cloud, "cloud model: local model unavailable")]
    if complexity.prompt_chars > policy.max_local_prompt_chars:
        plan = [p for p in plan if p[0].is_cloud]
    return plan
