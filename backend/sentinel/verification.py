"""Independent, deterministic verification of a report against the original sources.

Nothing here trusts the generator: citations are re-resolved from stored documents and
every description and command is re-derived from the cited lines.
"""

from pydantic import ValidationError

from .ai.reasoning import SHELLISH
from .logs.parser import Record
from .retrieval.markdown import Document, section_map
from .retrieval.steps import describe
from .schemas import Citation, IncidentReport, ItemStatus, Verification, VerificationCheck, VerificationResults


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
    """Return a copy of the report with citation statuses and verification results filled in."""
    report = report.model_copy(deep=True)
    checks: list[VerificationCheck] = []
    fatal = degraded = False

    def check(name: str, problems: list[str], ok: str, critical: bool = True):
        nonlocal fatal, degraded
        checks.append(VerificationCheck(name=name, passed=not problems,
                                        detail=ok if not problems else "; ".join(problems[:5])))
        if problems:
            fatal, degraded = fatal or critical, True

    verdicts: dict[str, str | None] = {}
    citation_problems, item_problems = [], []
    for citation in [*report.citations, *(i.citation for i in report.remediation_checklist)]:
        reason = citation_failure(citation, documents)
        citation.verification_status = ItemStatus.REJECTED if reason else ItemStatus.VERIFIED
        citation.failure_reason = reason
        verdicts[citation.citation_id] = reason
        if reason:
            citation_problems.append(f"{citation.citation_id}: {reason}")
    check("citation_integrity", sorted(set(citation_problems)),
          f"{len(verdicts)} citation(s) match the original Markdown line for line", critical=False)

    listed = {c.citation_id: c for c in report.citations}
    for item in report.remediation_checklist:
        problem = None
        if item.citation.citation_id not in listed:
            problem = "citation is missing from the citation list"
        elif listed[item.citation.citation_id].model_dump() != item.citation.model_dump():
            problem = "citation differs from the listed citation"
        else:
            description, commands = describe(item.citation.passage)
            if item.description != description:
                problem = "description is not derived from the cited passage"
            elif item.commands != list(commands):
                problem = "commands differ from the cited passage"
        if problem or item.citation.failure_reason:
            item.citation.verification_status = ItemStatus.REJECTED
            item.citation.failure_reason = item.citation.failure_reason or problem
            if problem:
                item_problems.append(f"{item.step_id}: {problem}")
    check("remediation_provenance", item_problems,
          f"{len(report.remediation_checklist)} step(s) and their commands come verbatim from cited passages",
          critical=False)
    rejected = [i.step_id for i in report.remediation_checklist
                if i.citation.verification_status == ItemStatus.REJECTED]
    check("remediation_source_coverage", [f"{len(rejected)} step(s) have no verified source"] if rejected else [],
          "every remediation step has a verified source", critical=False)

    evidence = {e.evidence_id: e for e in report.supporting_evidence}
    problems = []
    for item in evidence.values():
        if item.kind == "log":
            record = records.get(item.record_id or "")
            if record is None:
                problems.append(f"{item.evidence_id}: log record does not exist")
            elif item.excerpt not in record.raw:
                problems.append(f"{item.evidence_id}: excerpt is not in the original record")
        elif verdicts.get(item.citation_id or "", "unknown citation") is not None:
            problems.append(f"{item.evidence_id}: runbook citation is not verified")
    referenced = [r for entry in report.timeline for r in entry.record_ids] + \
                 [r for anomaly in report.detected_anomalies for r in anomaly.record_ids]
    if missing := {r for r in referenced if r not in records}:
        problems.append(f"{len(missing)} timeline or anomaly record reference(s) do not exist")
    used = [i for h in report.alternative_hypotheses for i in h.evidence_ids]
    if report.probable_root_cause:
        used += report.probable_root_cause.evidence_ids
    if unknown := set(used) - set(evidence):
        problems.append(f"unknown evidence id(s): {', '.join(sorted(unknown))}")
    check("evidence_references", problems, f"{len(evidence)} evidence item(s) resolve to original records")

    cause = report.probable_root_cause
    problems = []
    if cause:
        if not any(evidence.get(i) and evidence[i].kind == "log" for i in cause.evidence_ids):
            problems.append("root cause has no log evidence")
        corpus = _normalise(" ".join([r.raw for r in records.values()] + [d.content for d in documents.values()]))
        narrative = " ".join([report.summary, cause.statement, cause.explanation])
        for match in SHELLISH.finditer(narrative):
            if _normalise(match[0].strip("`")) not in corpus:
                snippet = " ".join(match[0].split())[:60]
                problems.append(f"narrative contains unsourced command text: {snippet}")
    check("root_cause_support", problems,
          "root cause is backed by log evidence" if cause else "no cause claimed (inconclusive)")

    uncovered = ["no applicable runbook step was found for the identified cause"] \
        if cause and not report.remediation_checklist else []
    check("remediation_available", uncovered, "remediation guidance is present where a cause is claimed",
          critical=False)

    try:
        IncidentReport.model_validate_json(report.model_dump_json())
        problems = []
    except ValidationError as error:
        problems = [f"{error.error_count()} schema violation(s)"]
    check("schema_compliance", problems, "report matches the strict schema")

    if report.remediation_checklist and len(rejected) == len(report.remediation_checklist):
        fatal = True
    status = Verification.UNVERIFIED if fatal else Verification.PARTIALLY_VERIFIED if degraded else Verification.VERIFIED
    report.verification_results = VerificationResults(status=status, checks=checks)
    return report
