"""Failure taxonomy shared by classification, correlation and retrieval.

`pattern` marks a log message as direct evidence of a cause. `topics` are the words a
runbook must contain to be considered applicable to that cause.
"""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Failure:
    key: str
    label: str
    pattern: re.Pattern
    weight: float
    topics: tuple[str, ...]


def _f(key: str, label: str, pattern: str, weight: float, *topics: str) -> Failure:
    return Failure(key, label, re.compile(pattern, re.I), weight, topics)


FAILURES: tuple[Failure, ...] = (
    _f("db_pool_exhaustion", "Database connection pool exhaustion",
       r"(connection )?pool (is )?(exhausted|full)|too many (clients|connections)|remaining connection slots"
       r"|timeout (waiting for|acquiring)( a)? (idle |database )?connection|QueuePool limit", 1.0,
       "connection pool", "max_connections", "database connection"),
    _f("memory_exhaustion", "Memory exhaustion",
       r"OutOfMemory|out of memory|OOM[- ]?kill|heap (space|limit)|MemoryError|memory (limit|usage) (exceeded|critical)"
       r"|GC overhead limit", 1.0, "memory", "heap", "oom"),
    _f("dns_failure", "DNS resolution failure",
       r"NXDOMAIN|SERVFAIL|ENOTFOUND|EAI_AGAIN|getaddrinfo|could not resolve|name or service not known"
       r"|temporary failure in name resolution|DNS (lookup|resolution) failed", 1.0, "dns", "resolution", "resolver"),
    _f("auth_failure", "Authentication credential or certificate failure",
       r"certificate (has )?expired|CERTIFICATE_VERIFY_FAILED|x509|signing key (not found|expired|mismatch)"
       r"|invalid signature|unknown kid|JWKS|token signature verification failed", 1.0,
       "certificate", "signing key", "authentication", "token"),
    _f("disk_full", "Disk space exhaustion",
       r"no space left on device|ENOSPC|disk (is )?full|disk usage (at )?(9\d|100)%", 1.0, "disk", "storage", "volume"),
    _f("slow_dependency", "Slow queries or lock contention",
       r"slow query|lock wait timeout|deadlock detected|statement timeout|sequential scan on", 0.85,
       "slow query", "lock", "index", "query"),
    _f("cache_failure", "Cache cluster failure",
       r"(redis|cache|memcached)[^.]{0,40}(unreachable|node (is )?down|failover|CLUSTERDOWN)|CLUSTERDOWN"
       r"|READONLY You can't write", 0.9, "cache", "redis", "failover"),
    _f("process_crash", "Process crash",
       r"segmentation fault|SIGSEGV|CrashLoopBackOff|panic:|core dumped|exited with (code|status) [1-9]", 0.75,
       "crash", "restart", "exit"),
    _f("rate_limit", "Rate limit or quota exhaustion",
       r"rate limit exceeded|quota exceeded|429 Too Many Requests|throttl(ed|ing)", 0.7, "rate limit", "quota"),
    _f("connection_refused", "Dependency refusing connections",
       r"ECONNREFUSED|connection refused|no route to host", 0.45, "connection refused", "network", "port"),
)

BY_KEY = {failure.key: failure for failure in FAILURES}

SYMPTOM = re.compile(
    r"upstream|downstream|\b50[234]\b|circuit breaker|request failed|failed to (call|reach|fetch)"
    r"|timed? ?out (calling|waiting for response)|retry|retrying|fallback|dependency unavailable", re.I)
CHANGE = re.compile(
    r"\bdeploy(ed|ment)?\b|\brollout\b|config(uration)? (changed|reload|updated)|feature flag|scaled (up|down)"
    r"|restart(ed|ing)?\b|migration (started|applied)|\brotat(ed|ion)\b|evict(ed|ion)|failover", re.I)
HEARTBEAT = re.compile(
    r"health[- ]?check|heartbeat|GET /(healthz?|ready|live|metrics|ping)\b|keep[- ]?alive|metrics flushed", re.I)


def match_failure(text: str) -> Failure | None:
    for failure in FAILURES:
        if failure.pattern.search(text):
            return failure
    return None
