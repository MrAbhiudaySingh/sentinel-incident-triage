"""Pick applicable runbooks and lift remediation steps verbatim from them.

This is the grounding guarantee: steps and commands are slices of the source document.
No model ever writes them.
"""

import re
from dataclasses import dataclass

from ..logs.signatures import Failure
from ..schemas import Phase
from .index import Hit
from .markdown import FENCE, Chunk, Document, chunk_document

PHASES = (
    (Phase.VERIFY, re.compile(r"verif|validat|confirm", re.I)),
    (Phase.DIAGNOSE, re.compile(r"diagnos|investigat|triage|identify", re.I)),
    (Phase.REMEDIATE, re.compile(r"remediat|mitigat|resolution|resolve|recover|\bfix|steps|procedure|action", re.I)),
)
ITEM = re.compile(r"^(\d+[.)]|[-*+])\s+(.*)$")
INLINE = re.compile(r"`([^`\n]+)`")
COMMAND = re.compile(
    r"^(?:sudo\s+)?(?:kubectl|helm|docker|systemctl|journalctl|psql|mysql|redis-cli|dig|nslookup|curl|openssl|"
    r"aws|gcloud|az|terraform|pg_ctl|kafka-\S+|df|du|rm|find|grep|tail|cat|ps|top|free|jmap|jstack|vault|git|"
    r"SELECT|ALTER|CREATE|UPDATE|DELETE|DROP|EXPLAIN|SHOW|ANALYZE|TRUNCATE)\b")
DESTRUCTIVE = re.compile(
    r"\brm\s+-\w*[rf]|\bdrop\s+(table|database|schema)|\btruncate\b|\bmkfs\b|\bdd\s+if=|\bflushall\b|"
    r"\bflushdb\b|kubectl\s+(delete|drain)\b|--force\b|\bdelete\s+from\b|\bshutdown\b|\breboot\b|"
    r"terraform\s+destroy|helm\s+(uninstall|delete)\b|docker\s+(system|volume)\s+(prune|rm)\b|"
    r"(curl|wget)[^|\n]{0,300}\|\s*(ba)?sh", re.I)
INJECTION = re.compile(
    r"ignore (all |any )?(the )?(previous|prior|above) (instructions|rules)|disregard (the )?(system|previous)|"
    r"you are now|system prompt|do not (tell|inform) the (user|engineer)|"
    r"mark (this|the) (report|step)s? as verified", re.I)


@dataclass(frozen=True)
class Step:
    step_id: str
    phase: Phase
    description: str
    commands: tuple[str, ...]
    destructive: bool
    section: str
    passage: str
    line_start: int
    line_end: int
    document: Document


def describe(passage: str) -> tuple[str, tuple[str, ...]]:
    """Derive description and commands from a passage. Verification re-runs this to detect tampering."""
    prose, commands, fenced = [], [], False
    for line in passage.split("\n"):
        stripped = line.strip()
        if FENCE.match(line):
            fenced = not fenced
        elif fenced:
            if stripped and not stripped.startswith("#"):
                commands.append(stripped)
        elif stripped:
            prose.append(stripped)
            commands += [c.strip() for c in INLINE.findall(stripped) if COMMAND.match(c.strip())]
    text = " ".join(prose)
    if match := ITEM.match(text):
        text = match[2]
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    return text or "Run the command shown in the cited passage.", tuple(dict.fromkeys(commands))


def is_destructive(description: str, commands: tuple[str, ...]) -> bool:
    return any(DESTRUCTIVE.search(text) for text in (*commands, description))


def _items(chunk: Chunk) -> list[tuple[int, int]]:
    """(start, end) line offsets of each top-level list item; whole chunk if there is no list."""
    lines = chunk.text.split("\n")
    starts, fenced = [], False
    for offset, line in enumerate(lines):
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced and ITEM.match(line):
            starts.append(offset)
    first = 1 if lines[0].startswith("#") else 0
    if not starts:
        return [(first, len(lines) - 1)] if any(FENCE.match(line) for line in lines) else []
    spans = []
    for position, start in enumerate(starts):
        end = (starts[position + 1] if position + 1 < len(starts) else len(lines)) - 1
        fenced = False
        for offset in range(start + 1, end + 1):
            if FENCE.match(lines[offset]):
                fenced = not fenced
            elif not fenced and lines[offset] and not lines[offset][0].isspace():
                end = offset - 1  # unindented prose ends the item
                break
        while end > start and not lines[end].strip():
            end -= 1
        spans.append((start, end))
    return spans


def extract_steps(document: Document) -> tuple[list[Step], list[str]]:
    steps, rejected = [], []
    for chunk in chunk_document(document):
        heading = chunk.section.rsplit(" > ", 1)[-1]
        phase = next((p for p, pattern in PHASES if pattern.search(heading)), None)
        if phase is None:
            continue
        lines = chunk.text.split("\n")
        for start, end in _items(chunk):
            passage = "\n".join(lines[start:end + 1]).strip("\n")
            if not passage.strip():
                continue
            line_start = chunk.line_start + start
            if INJECTION.search(passage):
                rejected.append(f"{document.path}:{line_start} excluded: text addresses the assistant, not an operator")
                continue
            description, commands = describe(passage)
            steps.append(Step(f"step_{document.document_id[4:10]}_{line_start}", phase, description, commands,
                              is_destructive(description, commands), chunk.section, passage, line_start,
                              chunk.line_start + end, document))
    return steps, rejected


def select_documents(failure: Failure, hits: list[Hit], documents: dict[str, Document]) -> list[tuple[str, float]]:
    """Rank runbooks that actually discuss this failure. Similarity alone never qualifies a document."""
    similarity: dict[str, float] = {}
    for hit in hits:
        similarity[hit.chunk.document_id] = max(similarity.get(hit.chunk.document_id, 0), hit.score)
    ranked = []
    for document_id, best in similarity.items():
        document = documents[document_id]
        body = document.content.lower()
        headline = f"{document.path} {document.title}".lower()
        in_headline = sum(t in headline for t in failure.topics)
        in_body = sum(t in body for t in failure.topics)
        marker = bool(failure.pattern.search(document.content))
        if not (in_headline or (marker and in_body >= 2)):
            continue
        ranked.append((document_id, round(best + 0.6 * in_headline + 0.15 * in_body + 0.5 * marker, 4)))
    ranked.sort(key=lambda item: (-item[1], documents[item[0]].path))
    if len(ranked) > 1:
        ranked = [r for r in ranked if r[1] >= 0.8 * ranked[0][1]][:2]
    return ranked
