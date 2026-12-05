"""Remove credentials and personal data before anything leaves the machine."""

import re

_RULES = [
    ("private_key",
     re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.{0,8000}?-----END [A-Z ]*PRIVATE KEY-----", re.S), None),
    ("jwt", re.compile(r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b"), None),
    ("bearer", re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 [REDACTED:token]"),
    # every repetition is bounded: unbounded ones backtrack quadratically on hostile input
    ("url_credentials", re.compile(r"(?i)\b([a-z][a-z0-9+.-]{0,30}://)[^\s/:@]{1,256}:[^\s/@]{1,256}@"),
     r"\1[REDACTED:credentials]@"),
    ("secret", re.compile(
        r"(?i)((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|token|authorization|cookie)[\w-]{0,40}"
        r"\"?\s{0,4}[=:]\s{0,4}\"?)(?!\[REDACTED)[^\s\",;&]{3,}"), r"\1[REDACTED:secret]"),
    ("api_key",
     re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b"), None),
    ("email", re.compile(r"\b[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,190}\b"), None),
    ("card", re.compile(r"\b(?:\d[ -]?){13,16}\b"), None),
    ("ip", re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"), None),
]


def redact(text: str) -> tuple[str, dict[str, int]]:
    counts: dict[str, int] = {}
    for name, pattern, replacement in _RULES:
        text, found = pattern.subn(replacement or f"[REDACTED:{name}]", text)
        if found:
            counts[name] = found
    return text, counts
