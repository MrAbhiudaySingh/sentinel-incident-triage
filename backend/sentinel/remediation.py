"""Runbook steps for a cause: found by retrieval, lifted verbatim, each carrying its citation."""

from collections.abc import Sequence

from .correlation import Candidate
from .retrieval.index import Index
from .retrieval.markdown import Document
from .retrieval.steps import Step, extract_steps, select_documents
from .schemas import Citation, ItemStatus, Phase, RemediationItem

SEARCH_HITS = 40
MAX_STEPS = 30
QUERY_LOG_CHARS = 600
_PHASE_ORDER = {Phase.DIAGNOSE: 0, Phase.REMEDIATE: 1, Phase.VERIFY: 2}


def find_steps(candidate: Candidate, index: Index, documents: dict[str, Document]) -> tuple[list[Step], list[str]]:
    """Steps from the runbooks that cover this failure, and a note for every passage that was excluded."""
    query = " ".join([candidate.failure.label, *candidate.failure.topics, candidate.group.service,
                      candidate.group.text[:QUERY_LOG_CHARS]])
    ranked = select_documents(candidate.failure, index.search(query, limit=SEARCH_HITS), documents)
    found: list[tuple[int, Step]] = []
    rejected: list[str] = []
    for rank, (document_id, _) in enumerate(ranked):
        steps, excluded = extract_steps(documents[document_id])
        found += [(rank, step) for step in steps]
        rejected += excluded
    found.sort(key=lambda pair: (_PHASE_ORDER[pair[1].phase], pair[0], pair[1].line_start))
    # two runbooks often repeat a step word for word; the better ranked copy keeps its citation
    unique: dict[tuple, Step] = {}
    for _, step in found:
        unique.setdefault((step.phase, step.description, step.commands), step)
    return list(unique.values())[:MAX_STEPS], rejected


def _citation(step: Step) -> Citation:
    # rejected until the verifier has re-read the source
    return Citation(citation_id=step.step_id.replace("step_", "cit_"), document_id=step.document.document_id,
                    source_path=step.document.path, section=step.section, passage=step.passage,
                    line_start=step.line_start, line_end=step.line_end, content_sha256=step.document.sha256,
                    verification_status=ItemStatus.REJECTED, failure_reason="not yet verified")


def checklist(steps: Sequence[Step], priority: Sequence[str]) -> list[RemediationItem]:
    """Numbered items: diagnose, remediate, verify. `priority` only reorders steps within a phase."""
    rank = {step_id: position for position, step_id in reversed(list(enumerate(priority)))}
    ordered = sorted(steps, key=lambda s: (_PHASE_ORDER[s.phase], rank.get(s.step_id, len(priority))))
    return [RemediationItem(step_id=s.step_id, order=number, phase=s.phase, description=s.description,
                            commands=list(s.commands), risk="destructive" if s.destructive else "review",
                            requires_human_review=True, citation=_citation(s))
            for number, s in enumerate(ordered, 1)]
