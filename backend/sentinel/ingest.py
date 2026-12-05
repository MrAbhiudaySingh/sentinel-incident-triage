"""Validation of untrusted files. Filenames are labels only and are never used as filesystem paths."""

import re
from pathlib import Path

LOG_EXTENSIONS = (".log", ".txt", ".json", ".jsonl", ".ndjson")
RUNBOOK_EXTENSIONS = (".md", ".markdown")


class IngestError(ValueError):
    pass


def safe_name(name: str) -> str:
    base = name.replace("\\", "/").rsplit("/", 1)[-1]
    base = re.sub(r"[^\w.\- ()]", "_", base).strip(" .")
    return base[-120:] or "file"


def decode(name: str, data: bytes, extensions: tuple[str, ...], max_bytes: int) -> tuple[str, str]:
    name = safe_name(name)
    if not name.lower().endswith(extensions):
        raise IngestError(f"{name}: unsupported file type. Use {', '.join(extensions)}.")
    if len(data) > max_bytes:
        raise IngestError(f"{name}: larger than {max_bytes // 1024 // 1024} MB.")
    if b"\x00" in data:
        raise IngestError(f"{name}: looks like a binary file.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise IngestError(f"{name}: not valid UTF-8 text.") from None
    if not text.strip():
        raise IngestError(f"{name}: file is empty.")
    return name, text


def unique_names(files: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Number repeated names. Names become record and document ids, so no two files may end up with the same one."""
    taken: set[str] = set()
    result = []
    for name, text in files:
        stem, dot, extension = name.rpartition(".")
        if not dot:
            stem, extension = name, ""
        candidate, copy = name, 1
        while candidate in taken:  # the numbered form can itself be the name of another upload
            copy += 1
            candidate = f"{stem}-{copy}{dot}{extension}"
        taken.add(candidate)
        result.append((candidate, text))
    return result


def read_folder(folder: Path) -> list[tuple[str, str]]:
    """The (name, text) pairs of a bundled sample folder, in a stable order."""
    return [(p.name, p.read_text("utf-8")) for p in sorted(folder.iterdir()) if p.is_file()]
