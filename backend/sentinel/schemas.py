"""The strict incident report contract used for downstream webhooks.

Every model forbids unknown fields and runs in strict mode (no type coercion).
The report contains no wall-clock values, so identical inputs give identical JSON.
"""

from enum import Enum
from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SCHEMA_VERSION: Final = "1.0"

# where an engineer has got to with an investigation; not part of the report itself
Workflow = Literal["open", "investigating", "mitigated", "resolved"]
ACTIVE_WORKFLOWS: tuple[Workflow, ...] = ("open", "investigating")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class LogLevel(str, Enum):
    DEBUG = "debug"
    INFO = "info"
    WARNING = "warning"
    ERROR = "error"
    CRITICAL = "critical"


class Category(str, Enum):
    NOISE = "noise"
    INFO = "info"
    RELATED = "related"
    WARNING = "warning"
    ERROR = "error"
    CRITICAL = "critical"


class Severity(str, Enum):
    CRITICAL = "critical"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class ReportStatus(str, Enum):
    ROOT_CAUSE_IDENTIFIED = "root_cause_identified"
    INCONCLUSIVE = "inconclusive"


class Verification(str, Enum):
    VERIFIED = "verified"
    PARTIALLY_VERIFIED = "partially_verified"
    UNVERIFIED = "unverified"


class ItemStatus(str, Enum):
    VERIFIED = "verified"
    REJECTED = "rejected"


class Phase(str, Enum):
    DIAGNOSE = "diagnose"
    REMEDIATE = "remediate"
    VERIFY = "verify"


class Role(str, Enum):
    INITIATING = "initiating"
    SYMPTOM = "symptom"
    RELATED = "related"


class TimelineEntry(Strict):
    timestamp: str | None
    service: str
    level: LogLevel
    title: str
    role: Role
    group_id: str
    occurrences: int = Field(ge=1)
    record_ids: list[str] = Field(min_length=1)


class Anomaly(Strict):
    group_id: str
    service: str
    level: LogLevel
    category: Category
    signature: str
    sample_message: str
    occurrences: int = Field(ge=1)
    first_seen: str | None
    last_seen: str | None
    record_ids: list[str] = Field(min_length=1)
    stack_trace: str | None


class AffectedService(Strict):
    name: str
    impact: Literal["origin", "degraded", "observed"]
    error_events: int = Field(ge=0)
    depends_on: list[str]


class Evidence(Strict):
    evidence_id: str
    kind: Literal["log", "runbook"]
    record_id: str | None
    citation_id: str | None
    excerpt: str = Field(min_length=1)
    note: str


class RootCause(Strict):
    category: str
    service: str
    statement: str
    explanation: str
    explanation_source: Literal["rules", "model"]
    observed_facts: list[str] = Field(min_length=1)
    inferences: list[str]
    causal_chain: list[str]
    evidence_ids: list[str] = Field(min_length=1)


class Confidence(Strict):
    score: float = Field(ge=0, le=1)
    level: Literal["low", "medium", "high", "none"]
    factors: list[str]


class Hypothesis(Strict):
    statement: str
    service: str
    category: str
    score: float
    evidence_ids: list[str]
    why_less_likely: str


class Citation(Strict):
    citation_id: str
    document_id: str
    source_path: str
    section: str
    passage: str = Field(min_length=1)
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    content_sha256: str
    verification_status: ItemStatus
    failure_reason: str | None

    @model_validator(mode="after")
    def _line_order(self):
        if self.line_end < self.line_start:
            raise ValueError("line_end is before line_start")
        return self


class RemediationItem(Strict):
    step_id: str
    order: int = Field(ge=1)
    phase: Phase
    description: str = Field(min_length=1)
    commands: list[str]
    risk: Literal["review", "destructive"]
    requires_human_review: Literal[True]
    citation: Citation


class VerificationCheck(Strict):
    name: str
    passed: bool
    detail: str


class VerificationResults(Strict):
    status: Verification
    checks: list[VerificationCheck]


class Analysis(Strict):
    provider: str
    model: str | None
    routing_reason: str


class NoiseStats(Strict):
    total_records: int = Field(ge=0)
    noise_records: int = Field(ge=0)
    info_records: int = Field(ge=0)
    signal_records: int = Field(ge=0)
    groups: int = Field(ge=0)


class IncidentReport(Strict):
    schema_version: Literal["1.0"]
    incident_id: str
    incident_title: str
    summary: str
    severity: Severity
    status: ReportStatus
    affected_services: list[AffectedService]
    timeline: list[TimelineEntry]
    detected_anomalies: list[Anomaly]
    probable_root_cause: RootCause | None
    confidence: Confidence
    supporting_evidence: list[Evidence]
    alternative_hypotheses: list[Hypothesis]
    remediation_checklist: list[RemediationItem]
    citations: list[Citation]
    verification_results: VerificationResults
    investigation_limitations: list[str]
    noise_statistics: NoiseStats
    analysis: Analysis

    @model_validator(mode="after")
    def _status_matches_cause(self):
        if (self.status == ReportStatus.INCONCLUSIVE) != (self.probable_root_cause is None):
            raise ValueError("status and probable_root_cause disagree")
        return self
