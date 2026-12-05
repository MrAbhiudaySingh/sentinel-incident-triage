"""Validation of untrusted files. Filenames are labels only and are never used as filesystem paths."""

import re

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
    seen: dict[str, int] = {}
    result = []
    for name, text in files:
        seen[name] = seen.get(name, 0) + 1
        if seen[name] > 1:
            stem, dot, extension = name.rpartition(".")
            name = f"{stem}-{seen[name]}{dot}{extension}"
        result.append((name, text))
    return result
