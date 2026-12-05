"""Independent, deterministic verification of a report against the original sources.

Nothing here trusts the generator: citations are re-resolved from stored documents and
every description and command is re-derived from the cited lines.
"""

import re
from collections import Counter

from pydantic import ValidationError

from .ai.reasoning import SHELLISH
from .logs.parser import Record
from .retrieval.markdown import Document, section_map
from .retrieval.steps import describe, is_destructive
from .schemas import (
    Citation,
    Evidence,
    IncidentReport,
    ItemStatus,
    Verification,
    VerificationCheck,
    VerificationResults,
)
from .sections import MAX_CONFIDENCE, level_of

# destructive commands together with what they act on: naming the tool somewhere in a source is not enough
TARGETED = re.compile(
    r"\b(?:kubectl\s+(?:delete|drain)(?:\s+[\w./-]+){1,2}|rm\s+-\w*[rf]\w*\s+[\w./~*-]+|"
    r"drop\s+(?:table|database|schema)\s+[\w.-]+|truncate\s+table\s+[\w.-]+|"
    r"terraform\s+destroy|helm\s+(?:uninstall|delete)\s+[\w.-]+)", re.I)


def citation_failure(citation: Citation, documents: dict[str, Document]) -> str | None:
    document = documents.get(citation.document_id)
    if document is None:
        return "document is not in the indexed source collection"
    if citation.source_path != document.path:
        return "source path does not match the indexed document"
    if citation.content_sha256 != document.sha256:
        return "document content changed since it was cited"
    lines = document.content.split("\n")
    if not 1 <= citation.line_start <= citation.line_end <= len(lines):
        return "line range is outside the document"
    if "\n".join(lines[citation.line_start - 1:citation.line_end]).strip("\n") != citation.passage:
        return "passage does not match the cited lines"
    if section_map(document.content)[citation.line_start - 1] != citation.section:
        return "section does not contain the cited lines"
    return None


def _normalise(text: str) -> str:
    return " ".join(text.split()).lower()


def verify(report: IncidentReport, documents: dict[str, Document], records: dict[str, Record]) -> IncidentReport:
    """Return a copy of the report with citation statuses and verification results filled in.

    A failed critical check makes the report unverified. Any other failure makes it partially verified,
    unless every remediation step lost its source, which leaves nothing to rely on.
    """
    report = report.model_copy(deep=True)
    checks: list[VerificationCheck] = []
    fatal = False

    def check(name: str, problems: list[str], ok: str, critical: bool = True) -> None:
        nonlocal fatal
        checks.append(VerificationCheck(name=name, passed=not problems,
                                        detail=ok if not problems else "; ".join(problems[:5])))
        fatal = fatal or (critical and bool(problems))

    verdicts, broken = _judge_citations(report, documents)
    check("citation_integrity", broken,
          f"{len(verdicts)} citation(s) match the original Markdown line for line", critical=False)
    steps = report.remediation_checklist
    check("remediation_provenance", _check_provenance(report),
          f"{len(steps)} step(s) and their commands come verbatim from cited passages", critical=False)
    rejected = sum(i.citation.verification_status == ItemStatus.REJECTED for i in steps)
    check("remediation_source_coverage", [f"{rejected} step(s) have no verified source"] if rejected else [],
          "every remediation step has a verified source", critical=False)
    check("evidence_references", _reference_problems(report, documents, records, verdicts),
          f"{len({e.evidence_id for e in report.supporting_evidence})} evidence item(s) resolve to original records")
    cause = report.probable_root_cause
    check("root_cause_support", _cause_problems(report, documents, records),
          "root cause is backed by log evidence" if cause else "no cause claimed (inconclusive)")
    uncovered = ["no applicable runbook step was found for the identified cause"] if cause and not steps else []
    check("remediation_available", uncovered, "remediation guidance is present where a cause is claimed",
          critical=False)
    check("schema_compliance", _schema_problems(report), "report matches the strict schema")

    if fatal or (steps and rejected == len(steps)):
        status = Verification.UNVERIFIED
    elif all(c.passed for c in checks):
        status = Verification.VERIFIED
    else:
        status = Verification.PARTIALLY_VERIFIED
    report.verification_results = VerificationResults(status=status, checks=checks)
    return report


def _judge_citations(report: IncidentReport,
                     documents: dict[str, Document]) -> tuple[dict[str, str | None], list[str]]:
    """Re-read every citation from its source and mark it.

    Returns the verdict by citation id, and every failure: each id appears twice (in the list and on its
    step), and a bad copy must be reported even when the other one is sound.
    """
    verdicts: dict[str, str | None] = {}
    broken: set[str] = set()
    for citation in [*report.citations, *(i.citation for i in report.remediation_checklist)]:
        reason = citation_failure(citation, documents)
        citation.verification_status = ItemStatus.REJECTED if reason else ItemStatus.VERIFIED
        citation.failure_reason = reason
        verdicts[citation.citation_id] = reason
        if reason:
            broken.add(f"{citation.citation_id}: {reason}")
    return verdicts, sorted(broken)


def _check_provenance(report: IncidentReport) -> list[str]:
    """Each step must say exactly what its cited passage says. Steps that do not are marked rejected."""
    listed = {c.citation_id: c for c in report.citations}
    steps = Counter(i.step_id for i in report.remediation_checklist)
    problems = []
    for item in report.remediation_checklist:
        problem = None
        if steps[item.step_id] > 1:
            problem = "step appears more than once"
        elif item.citation.citation_id not in listed:
            problem = "citation is missing from the citation list"
        elif listed[item.citation.citation_id].model_dump() != item.citation.model_dump():
            problem = "citation differs from the listed citation"
        else:
            description, commands = describe(item.citation.passage)
            if item.description != description:
                problem = "description is not derived from the cited passage"
            elif item.commands != list(commands):
                problem = "commands differ from the cited passage"
            elif item.risk != "destructive" and is_destructive(description, commands):
                problem = "a destructive step is not labelled destructive"
        if problem or item.citation.failure_reason:
            item.citation.verification_status = ItemStatus.REJECTED
            item.citation.failure_reason = item.citation.failure_reason or problem
        if problem:
            problems.append(f"{item.step_id}: {problem}")
    return problems


def _evidence_problem(item: Evidence, records: dict[str, Record], citations: dict[str, Citation],
                      verdicts: dict[str, str | None]) -> str | None:
    """Why one evidence item cannot be trusted. A log item points at a record only, a runbook item at a citation only."""
    if item.kind == "log":
        record = records.get(item.record_id or "")
        if item.citation_id is not None:
            return "log evidence also claims a runbook citation"
        if record is None:
            return "log record does not exist"
        return None if item.excerpt in record.raw else "excerpt is not in the original record"
    if item.record_id is not None:
        return "runbook evidence also claims a log record"
    if verdicts.get(item.citation_id or "", "unknown citation") is not None:
        return "runbook citation is not verified"
    return None if item.excerpt in citations[item.citation_id or ""].passage else "excerpt is not in the cited passage"


def _repeated(ids: list[str]) -> list[str]:
    return sorted(i for i, n in Counter(ids).items() if n > 1)


def _reference_problems(report: IncidentReport, documents: dict[str, Document], records: dict[str, Record],
                        verdicts: dict[str, str | None]) -> list[str]:
    """Every id the report mentions must resolve to exactly one real record, citation or evidence item."""
    evidence_ids = [e.evidence_id for e in report.supporting_evidence]
    problems = []
    if repeated := _repeated(evidence_ids):
        problems.append(f"duplicate evidence id(s): {', '.join(repeated[:5])}")
    if repeated := _repeated([c.citation_id for c in report.citations]):
        problems.append(f"duplicate citation id(s): {', '.join(repeated[:5])}")
    copies = [*report.citations, *(i.citation for i in report.remediation_checklist)]
    citations = {c.citation_id: c for c in copies if citation_failure(c, documents) is None}
    for item in report.supporting_evidence:  # every item, so that no copy hides behind another
        if problem := _evidence_problem(item, records, citations, verdicts):
            problems.append(f"{item.evidence_id}: {problem}")
    referenced = [r for entry in report.timeline for r in entry.record_ids] + \
                 [r for anomaly in report.detected_anomalies for r in anomaly.record_ids]
    if missing := {r for r in referenced if r not in records}:
        problems.append(f"{len(missing)} timeline or anomaly record reference(s) do not exist")
    used = [i for h in report.alternative_hypotheses for i in h.evidence_ids]
    if report.probable_root_cause:
        used += report.probable_root_cause.evidence_ids
    if unknown := set(used) - set(evidence_ids):
        problems.append(f"unknown evidence id(s): {', '.join(sorted(unknown))}")
    return problems


def _confidence_problems(report: IncidentReport) -> list[str]:
    """Confidence must fit the claim: none without a cause, and with one a score and level the formula can give."""
    score, level = report.confidence.score, report.confidence.level
    if report.probable_root_cause is None:
        claimed = score or level != "none" or report.remediation_checklist
        return ["an inconclusive report claims confidence or remediation"] if claimed else []
    if score > MAX_CONFIDENCE or level != level_of(score):
        return ["confidence score and level are not ones the rules can produce"]
    return []


def _cause_problems(report: IncidentReport, documents: dict[str, Document], records: dict[str, Record]) -> list[str]:
    """A claimed cause needs log evidence from its own service, and its wording may not add commands."""
    cause = report.probable_root_cause
    if cause is None:
        return _confidence_problems(report)
    repeated = set(_repeated([e.evidence_id for e in report.supporting_evidence]))
    cited = [records[e.record_id] for e in report.supporting_evidence
             if e.evidence_id in cause.evidence_ids and e.evidence_id not in repeated
             and e.kind == "log" and e.record_id in records and e.excerpt in records[e.record_id].raw]
    problems = _confidence_problems(report)
    if not cited:
        problems.append("root cause has no log evidence")
    elif cause.service not in {r.service for r in cited}:
        problems.append("no cited log record comes from the root cause service")
    corpus = _normalise(" ".join([r.raw for r in records.values()] + [d.content for d in documents.values()]))
    narrative = " ".join([report.summary, cause.statement, cause.explanation])
    for match in [*SHELLISH.finditer(narrative), *TARGETED.finditer(narrative)]:
        if _normalise(match[0].strip("`").rstrip(".,;:")) not in corpus:
            snippet = " ".join(match[0].split())[:60]
            problems.append(f"narrative contains unsourced command text: {snippet}")
    return problems


def _schema_problems(report: IncidentReport) -> list[str]:
    try:
        IncidentReport.model_validate_json(report.model_dump_json())
    except ValidationError as error:
        return [f"{error.error_count()} schema violation(s)"]
    return []
