"""Regenerate the synthetic benchmark in benchmarks/scenarios. Seeded, so output is reproducible."""

import json
import random
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "benchmarks" / "scenarios"
START = datetime(2026, 11, 14, 9, 40, tzinfo=timezone.utc)

NOISE = [
    ("INFO", "GET /healthz 200 in {ms}ms"),
    ("INFO", "metrics flushed: {n} series"),
    ("INFO", "request completed status=200 route=/v1/items duration={ms}ms request_id=req-{hex}"),
    ("DEBUG", "cache lookup key=item:{n} hit=true"),
    ("INFO", "heartbeat ok seq={n}"),
    ("INFO", "background job finished: digest batch {n}"),
]
BACKGROUND_WARNING = ("WARN", "client {n} is using deprecated API version v1")


class Scenario:
    def __init__(self, name: str, title: str, services: list[str], seed: int, json_logs: bool = False):
        self.name, self.title, self.services, self.json_logs = name, title, services, json_logs
        self.random = random.Random(seed)
        self.events: list[tuple[float, str, str, str, str]] = []
        for _ in range(420):
            level, template = self.random.choice(NOISE)
            self.noise(self.random.uniform(0, 600), level, template)
        for _ in range(6):
            self.noise(self.random.uniform(0, 600), *BACKGROUND_WARNING)

    def _fill(self, template: str) -> str:
        return template.format(ms=self.random.randint(2, 90), n=self.random.randint(100, 9999),
                               hex=f"{self.random.getrandbits(32):08x}")

    def noise(self, at: float, level: str, template: str):
        self.events.append((at, level, self.random.choice(self.services), self._fill(template), "noise"))

    def signal(self, at: float, level: str, service: str, message: str, count: int = 1, every: float = 4.0):
        for i in range(count):
            moment = at + i * every + (self.random.uniform(0, 1) if i else 0)
            self.events.append((moment, level, service, self._fill(message), "incident"))

    def change(self, at: float, service: str, message: str):
        self.events.append((at, "INFO", service, message, "change"))

    def write(self, expected: dict, runbooks: dict[str, str]):
        folder = OUT / self.name
        (folder / "logs").mkdir(parents=True)
        (folder / "runbooks").mkdir()
        lines: dict[str, list[str]] = {}
        labels: dict[str, list[str]] = {"incident": [], "noise": [], "change": []}
        for at, level, service, message, label in sorted(self.events):
            # split by tier so correlation has to work across files
            edge = service == self.services[0]
            file = ("edge" if edge else "services") + (".jsonl" if self.json_logs else ".log")
            stamp = (START + timedelta(seconds=at)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            head, *stack = message.split("\n")
            if self.json_logs:
                row = {"timestamp": stamp, "level": level.lower(), "service": service, "message": head}
                if stack:
                    row["stack"] = "\n".join(stack)
                new = [json.dumps(row)]
            else:
                new = [f"{stamp} {level} [{service}] {head}", *stack]
            target = lines.setdefault(file, [])
            labels[label].append(f"{file}:{len(target) + 1}")
            target.extend(new)
        for file, content in lines.items():
            (folder / "logs" / file).write_text("\n".join(content) + "\n", "utf-8", newline="\n")
        for file, content in {**runbooks, **DISTRACTORS}.items():
            (folder / "runbooks" / file).write_text(content.strip() + "\n", "utf-8", newline="\n")
        (folder / "title.txt").write_text(self.title + "\n", "utf-8", newline="\n")
        (folder / "expected.json").write_text(json.dumps({**expected, "labels": labels}, indent=1) + "\n",
                                              "utf-8", newline="\n")


DISTRACTORS = {
    "onboarding.md": """
# New engineer onboarding

## Accounts
Ask your lead for access to the dashboards and the paging rota.

## Steps
1. Read the on-call expectations document.
2. Shadow one full rotation before taking the pager.
""",
    "release-process.md": """
# Release process

## Procedure
1. Announce the release window in the team channel.
2. Merge the release branch after two approvals.
3. Watch error dashboards for thirty minutes after rollout.
""",
}


def runbook(title: str, symptoms: str, diagnosis: str, remediation: str, verification: str) -> str:
    return f"""
# {title}

## Symptoms
{symptoms}

## Diagnosis
{diagnosis}

## Remediation
{remediation}

## Verification
{verification}
"""


DB = runbook(
    "Database connection pool exhaustion",
    "Requests fail with `QueuePool limit` or `connection pool exhausted`.",
    """1. Count active and idle sessions held on the database.

   ```sql
   SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
   ```
2. Check whether a recent deployment changed the connection pool size.""",
    """1. Restore the previous connection pool size by rolling back the last deployment.

   ```bash
   kubectl rollout undo deployment/orders-api
   ```
2. Terminate sessions that have been idle in a transaction for more than five minutes, after confirming ownership.""",
    "1. Confirm that no new connection pool errors appear for ten minutes.")

SLOW = runbook(
    "Slow query and lock contention",
    "Upstream callers report 504 while the database shows slow query warnings.",
    """1. List the longest running queries.

   ```sql
   SELECT pid, now() - query_start AS runtime, query FROM pg_stat_activity ORDER BY runtime DESC LIMIT 10;
   ```""",
    """1. Create the missing index concurrently so writes are not blocked.

   ```sql
   CREATE INDEX CONCURRENTLY idx_products_category ON products (category_id);
   ```
2. Refresh planner statistics with `ANALYZE products`.""",
    "1. Verify that the slow query warnings stop and p95 latency recovers.")

MEMORY = runbook(
    "Memory exhaustion and OOM kills",
    "Containers are OOMKilled or log OutOfMemoryError from the heap.",
    """1. Inspect current memory use of the pods.

   ```bash
   kubectl top pod -l app=image-worker
   ```""",
    """1. Raise the memory limit as a temporary mitigation.

   ```bash
   kubectl set resources deployment/image-worker --limits=memory=2Gi
   ```
2. Reduce worker concurrency until the heap growth is understood.""",
    "1. Confirm pods stay running and heap use is stable for fifteen minutes.")

CACHE = runbook(
    "Redis cache cluster failure",
    "Clients log CLUSTERDOWN or report the redis cache node as unreachable.",
    """1. Check cluster state from a healthy node.

   ```bash
   redis-cli -h redis-cache cluster info
   ```""",
    """1. Trigger a manual failover on the replica of the failed cache node.

   ```bash
   redis-cli -h redis-cache-replica cluster failover
   ```
2. Replace the failed node once the cluster reports ok.""",
    "1. Confirm cluster_state is ok and session errors stop.")

DNS = runbook(
    "DNS resolution failure",
    "Services log ENOTFOUND, SERVFAIL or temporary failure in name resolution.",
    """1. Query the failing name against the cluster resolver.

   ```bash
   dig smtp.mail.internal @10.96.0.10
   ```
2. Read recent resolver logs with `kubectl logs -n kube-system -l k8s-app=kube-dns`.""",
    """1. Restart the resolver after confirming its upstream forwarder is reachable.

   ```bash
   kubectl rollout restart -n kube-system deployment/coredns
   ```""",
    "1. Verify that DNS resolution succeeds from an application pod.")

AUTH = runbook(
    "Authentication signing key and certificate expiry",
    "Token signature verification fails or an expired certificate or signing key is reported.",
    """1. Inspect the expiry date of the certificate served by the auth endpoint.

   ```bash
   openssl s_client -connect auth.internal:443 -servername auth.internal
   ```""",
    """1. Rotate the signing key and publish the new key set before revoking the old one.

   ```bash
   vault write -f transit/keys/auth-signing/rotate
   ```
2. Restart authentication pods so they load the new signing key.""",
    "1. Confirm that newly issued tokens verify successfully at the gateway.")


def build():
    if OUT.exists():
        shutil.rmtree(OUT)

    s = Scenario("db-pool-exhaustion", "Database connection pool exhaustion",
                 ["api-gateway", "orders-api", "checkout-web"], 11)
    s.change(150, "orders-api", "deployment v2.14.0 rolled out: DB_POOL_SIZE changed from 40 to 5")
    s.signal(190, "WARN", "orders-api", "connection pool is exhausted: 5 of 5 in use, {n} waiting", 4, 6)
    s.signal(205, "ERROR", "orders-api",
             "failed to load order\nTraceback (most recent call last):\n  File \"/app/orders/repo.py\", line 88, in load\n"
             "    with engine.connect() as conn:\n"
             "sqlalchemy.exc.TimeoutError: QueuePool limit of size 5 overflow 0 reached, connection timed out", 14, 7)
    s.signal(215, "ERROR", "checkout-web", "request failed: upstream orders-api returned 503", 18, 6)
    s.signal(222, "ERROR", "api-gateway", "502 from upstream checkout-web on POST /checkout", 12, 9)
    s.signal(260, "CRITICAL", "checkout-web", "circuit breaker open for orders-api", 2, 60)
    s.write({"root_service": "orders-api", "root_category": "db_pool_exhaustion",
             "runbook": "db-connection-pool.md"}, {"db-connection-pool.md": DB, "memory-oom.md": MEMORY})

    s = Scenario("api-gateway-timeout", "API gateway timeouts from a slow dependency",
                 ["api-gateway", "search-service", "catalog-api"], 22)
    s.change(100, "search-service", "migration applied: dropped index on products.category_id")
    s.signal(140, "WARN", "search-service", "slow query took 28{n}ms: sequential scan on products", 22, 8)
    s.signal(170, "ERROR", "api-gateway", "upstream timed out calling search-service: 504 on GET /search", 25, 7)
    s.signal(200, "ERROR", "catalog-api", "request failed: timed out waiting for response from search-service", 9, 15)
    s.write({"root_service": "search-service", "root_category": "slow_dependency",
             "runbook": "slow-queries.md"}, {"slow-queries.md": SLOW, "dns-resolution.md": DNS})

    s = Scenario("memory-exhaustion", "Memory exhaustion in a worker",
                 ["upload-api", "image-worker", "thumbnail-cdn"], 33)
    s.signal(180, "WARN", "image-worker", "GC overhead limit approaching, heap {n} MB", 5, 12)
    s.signal(245, "CRITICAL", "image-worker",
             "unhandled error in resize job\njava.lang.OutOfMemoryError: Java heap space\n"
             "\tat com.acme.image.Resizer.decode(Resizer.java:142)\n\tat com.acme.image.Worker.run(Worker.java:57)", 3, 40)
    s.signal(250, "ERROR", "image-worker", "container terminated: OOMKilled", 3, 40)
    s.signal(255, "ERROR", "upload-api", "failed to reach image-worker, retrying job", 16, 8)
    s.signal(300, "WARN", "thumbnail-cdn", "fallback image served: image-worker did not respond", 8, 12)
    s.write({"root_service": "image-worker", "root_category": "memory_exhaustion",
             "runbook": "memory-oom.md"}, {"memory-oom.md": MEMORY, "db-connection-pool.md": DB})

    s = Scenario("cascading-failure", "Cascading failure from a cache node",
                 ["api-gateway", "redis-cache", "session-service", "checkout-service"], 44, json_logs=True)
    s.signal(200, "CRITICAL", "redis-cache", "redis node redis-cache-0 unreachable, CLUSTERDOWN hash slots uncovered", 2, 30)
    s.signal(204, "ERROR", "session-service", "failed to read session from redis-cache: CLUSTERDOWN", 20, 5)
    s.signal(212, "ERROR", "checkout-service", "request failed: upstream session-service returned 503", 15, 6)
    s.signal(220, "ERROR", "api-gateway", "503 from upstream checkout-service on POST /pay", 15, 6)
    s.signal(230, "CRITICAL", "api-gateway", "circuit breaker open for checkout-service", 1)
    s.write({"root_service": "redis-cache", "root_category": "cache_failure",
             "runbook": "redis-failover.md"}, {"redis-failover.md": CACHE, "slow-queries.md": SLOW})

    s = Scenario("dns-resolution", "DNS resolution failure",
                 ["api-gateway", "coredns", "notification-service"], 55)
    s.signal(160, "ERROR", "coredns", "SERVFAIL for smtp.mail.internal: upstream forwarder i/o timeout", 10, 11)
    s.signal(172, "ERROR", "notification-service",
             "send failed\nError: getaddrinfo ENOTFOUND smtp.mail.internal (resolver coredns)\n"
             "    at GetAddrInfoReqWrap.onlookup (node:dns:108:26)", 17, 7)
    s.signal(230, "ERROR", "api-gateway", "502 from upstream notification-service on POST /notify", 8, 16)
    s.write({"root_service": "coredns", "root_category": "dns_failure",
             "runbook": "dns-resolution.md"}, {"dns-resolution.md": DNS, "memory-oom.md": MEMORY})

    s = Scenario("auth-failure", "Authentication signing key expiry",
                 ["api-gateway", "auth-service", "profile-api"], 66)
    s.signal(210, "ERROR", "auth-service", "signing key expired: kid=key-2025 is past notAfter", 8, 13)
    s.signal(214, "ERROR", "api-gateway", "token signature verification failed using keys from auth-service", 24, 5)
    s.signal(228, "WARN", "profile-api", "retrying request: auth-service rejected token", 12, 9)
    s.write({"root_service": "auth-service", "root_category": "auth_failure",
             "runbook": "auth-key-rotation.md"}, {"auth-key-rotation.md": AUTH, "redis-failover.md": CACHE})

    s = Scenario("insufficient-evidence", "Symptoms only, no identifiable cause",
                 ["api-gateway", "billing-api", "ledger-service"], 77)
    s.signal(200, "ERROR", "api-gateway", "502 from upstream billing-api on GET /invoices", 11, 12)
    s.signal(206, "ERROR", "billing-api", "request failed with unexpected response from ledger-service", 7, 19)
    s.write({"root_service": None, "root_category": None, "runbook": None},
            {"db-connection-pool.md": DB, "dns-resolution.md": DNS})


if __name__ == "__main__":
    build()
    print(f"wrote scenarios to {OUT}")
