"""The numbered evidence a report cites. Every item points back to a log record or a runbook passage."""

from .logs.parser import Record
from .logs.pipeline import Group
from .schemas import Citation, Evidence

EXCERPT_CHARS = 500


def first_record(group: Group) -> Record:
    """The earliest occurrence. Records without a time sort last ("~" follows every timestamp)."""
    return min(group.records, key=lambda r: (r.timestamp or "~", r.record_id))


class EvidenceLedger:
    def __init__(self) -> None:
        self.items: list[Evidence] = []
        self._by_record: dict[str, str] = {}

    def log(self, record: Record, note: str) -> str:
        """Cite a log record once; citing it again returns the same id and keeps the first note."""
        if record.record_id not in self._by_record:
            excerpt = record.raw.split("\n")[0][:EXCERPT_CHARS]
            self._by_record[record.record_id] = self._add("log", excerpt, note, record_id=record.record_id)
        return self._by_record[record.record_id]

    def runbook(self, citation: Citation) -> str:
        return self._add("runbook", citation.passage[:EXCERPT_CHARS], f"runbook guidance in {citation.source_path}",
                         citation_id=citation.citation_id)

    def _add(self, kind: str, excerpt: str, note: str, record_id: str | None = None,
             citation_id: str | None = None) -> str:
        evidence_id = f"ev_{len(self.items) + 1:02d}"
        self.items.append(Evidence.model_validate({"evidence_id": evidence_id, "kind": kind, "record_id": record_id,
                                                   "citation_id": citation_id, "excerpt": excerpt, "note": note}))
        return evidence_id
