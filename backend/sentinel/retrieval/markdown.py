"""Heading-aware Markdown chunking that preserves exact source lines."""

import hashlib
import re
from dataclasses import dataclass

HEADING = re.compile(r"^(#{1,6})\s+(.{1,300}?)[\s#]*$")
FENCE = re.compile(r"^\s*(```|~~~)")
MAX_CHUNK_LINES = 60


@dataclass(frozen=True)
class Document:
    document_id: str
    collection_id: str
    path: str
    content: str
    sha256: str

    @property
    def title(self) -> str:
        return title_of(self.content, self.path)


@dataclass(frozen=True)
class Chunk:
    document_id: str
    path: str
    section: str  # "Title > Heading > Subheading"
    line_start: int
    line_end: int
    text: str

    @property
    def sha256(self) -> str:
        return hashlib.sha256(f"{self.section}\n{self.text}".encode()).hexdigest()


def title_of(content: str, fallback: str) -> str:
    """The first heading outside code fences: a `# comment` in a shell block is not a title."""
    fenced = False
    for line in content.splitlines():
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced and (match := HEADING.match(line)):
            return match[2]
    return fallback


def make_document(collection_id: str, path: str, content: str) -> Document:
    content = content.replace("\r\n", "\n").replace("\r", "\n")
    document_id = "doc_" + hashlib.sha256(f"{collection_id}|{path}".encode()).hexdigest()[:12]
    return Document(document_id, collection_id, path, content, hashlib.sha256(content.encode()).hexdigest())


def section_map(content: str) -> list[str]:
    """Heading path in effect at each line (index 0 = line 1). Headings in code fences are ignored."""
    stack: list[tuple[int, str]] = []
    fenced = False
    result = []
    for line in content.split("\n"):
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced and (match := HEADING.match(line)):
            level = len(match[1])
            stack = [item for item in stack if item[0] < level] + [(level, match[2])]
        result.append(" > ".join(title for _, title in stack))
    return result


def chunk_document(document: Document) -> list[Chunk]:
    lines = document.content.split("\n")
    sections = section_map(document.content)
    chunks: list[Chunk] = []
    start = 0
    fenced = False
    for index in range(len(lines) + 1):
        at_end = index == len(lines)
        boundary = at_end or sections[index] != sections[start]
        if not boundary and index - start >= MAX_CHUNK_LINES and not fenced and not lines[index].strip():
            boundary = True
        if boundary and index > start:
            first, last = start, index - 1
            while first <= last and not lines[first].strip():
                first += 1
            while last >= first and not lines[last].strip():
                last -= 1
            body = lines[first:last + 1]
            if any(line.strip() and not HEADING.match(line) for line in body):
                chunks.append(Chunk(document.document_id, document.path, sections[start] or document.path,
                                    first + 1, last + 1, "\n".join(body)))
            start = index
        if not at_end and FENCE.match(lines[index]):
            fenced = not fenced
    return chunks
