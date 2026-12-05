# SENTINEL: evidence-grounded incident triage

Upload noisy service logs and Markdown runbooks. Get the probable root cause, a timeline, and a remediation checklist in which every step is copied from a cited runbook passage. The output is a strict JSON report for downstream webhooks.

## Chosen vertical

**AI Incident Triage Engine**, for the on-call engineer who has thousands of log lines, a folder of runbooks and little time. The challenge asks for three things, and this is how each is met:

| Requirement | How SENTINEL meets it |
|---|---|
| Grounding and citation | Code slices remediation steps and commands out of the runbook. No model writes them. A separate verifier re-derives every step from its cited file, section, lines and content hash. |
| Deterministic output | Strict Pydantic schema (unknown fields rejected, no type coercion). The report holds no wall-clock values, so the same inputs give the same JSON. |
| Noise filtering | Repeated messages are grouped by signature, heartbeats and routine lines are set aside, and stack traces stay attached to the event that raised them. |

## Approach and logic

1. **Parse** plain text, syslog, epoch and JSON-lines logs. Each record keeps its file and line numbers.
2. **Group and classify** by masked signature into noise, info, related change, warning, error or critical.
3. **Correlate** across services using service names mentioned in messages and shared trace ids.
4. **Rank causes** with an additive score. Every contribution is listed. Being first in time never creates a cause on its own, and services that merely report another service's failure are penalised.
5. **Retrieve runbooks** with hybrid search (FAISS vectors plus BM25). A runbook must actually discuss the failure; similarity alone does not qualify it.
6. **Extract steps** verbatim from Diagnosis, Remediation and Verification sections, with exact line citations.
7. **Optionally ask a model** to choose among the supplied hypothesis, evidence and step ids and to explain the choice. Free-text commands are rejected.
8. **Verify** independently, then store the report.

If the evidence is weak or contradictory, the report says `inconclusive` and proposes no remediation.

The engine works fully without any model. A model can only refine the explanation and selection.

## How it works

```
React UI ──► FastAPI ──► parser ─► pipeline ─► correlation ─► retrieval ─► analysis ─► verification ─► SQLite
                                                                              │
                                                       optional: Ollama (local) or Anthropic (cloud)
```

Details, API contracts, data model and threat model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it

Needs Python 3.12 or later (developed on 3.14) and Node.js with npm. Commands are PowerShell, run from the repository root.

```powershell
python -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -e "./backend[test]"
```

```powershell
npm --prefix frontend ci
```

```powershell
npm --prefix frontend run build
```

```powershell
.\.venv\Scripts\python.exe -m sentinel
```

Open http://127.0.0.1:8000. On the Overview page, run a bundled sample, or start a new investigation with your own `.log`, `.txt`, `.json`, `.jsonl` or `.ndjson` files and `.md` runbooks.

On Linux or macOS use `.venv/bin/python` instead.

### Optional extras

* **Semantic embeddings.** Install `-e "./backend[semantic]"`, then start once with `$env:SENTINEL_EMBEDDER="st"` to download `all-MiniLM-L6-v2` (about 90 MB) from Hugging Face. Without it, a deterministic hashing embedder is used.
* **Local model.** Run [Ollama](https://ollama.com) with `llama3.1:8b`.
* **Cloud model.** Install `-e "./backend[cloud]"`, set `ANTHROPIC_API_KEY` in the shell, and allow cloud analysis in Settings. It is off by default and costs money. Data is redacted before it is sent. The Anthropic request enables server-side refusal fallbacks, so a declined request may be answered by a fallback model.

Configuration variables are listed in [.env.example](.env.example).

## Test and benchmark

```powershell
.\.venv\Scripts\python.exe -m pytest backend/tests
```

```powershell
npm --prefix frontend test
```

Run the benchmark from the `backend` folder:

```powershell
..\.venv\Scripts\python.exe -m sentinel.benchmark --embedder hash
```

### Measured results

7 synthetic scenarios, measured on one Windows 11 laptop. Raw output is in [benchmarks/](benchmarks/).

| Metric | Hashing embedder | MiniLM embedder |
|---|---|---|
| Root cause accuracy | 1.000 | 1.000 |
| Runbook selection accuracy | 1.000 | 1.000 |
| Critical event precision / recall | 0.862 / 1.000 | 0.862 / 1.000 |
| Noise rejection rate | 0.986 | 0.986 |
| Citation correctness | 1.000 | 1.000 |
| Unsupported remediation rate | 0.000 | 0.000 |
| Schema validity / determinism | 1.000 / 1.000 | 1.000 / 1.000 |
| Mean latency | 20 ms | 181 ms |

**Read these with caution.** The scenarios were written alongside the engine, so they show that it behaves as designed, not how well it generalises to real incidents. No model was involved in these runs.

Automated tests: 66 backend tests (92% line coverage) and 7 frontend tests. They include fabricated citations, invented commands, edited runbooks, prompt injection inside logs and runbooks, upload validation and hostile input sizes.

## Assumptions

* One engineer runs it on their own machine. There is no authentication, so the server listens on `127.0.0.1` only.
* Logs are UTF-8 text. Timestamps without a time zone are read as UTC.
* Runbooks are Markdown with headings such as Diagnosis, Remediation and Verification. Steps are only taken from sections like these.
* Logs and runbooks are untrusted data. Nothing in them is executed, and no command is ever run automatically.
* A verified citation proves a step is really in the runbook. It does not prove the runbook is correct. Every step requires human review.

## Limitations

* Ten failure types are recognised: connection pool, memory, DNS, authentication or certificate, disk, slow query or lock, cache, process crash, rate limit and refused connection. Anything else is reported as inconclusive.
* The Ollama and Anthropic providers are tested against fakes and mocked transports only. Neither has been exercised against a live model.
* Only the 100 busiest services are linked to each other.
* Limits per upload: 20 files, 5 MB per file, 20 MB per request, 100,000 log records.
* Storage is SQLite on local disk, unencrypted.

## Credits

[Inter](https://rsms.me/inter/) typeface (SIL Open Font License) and [Lucide](https://lucide.dev) icons (ISC). All logs and runbooks in `benchmarks/` are synthetic.
