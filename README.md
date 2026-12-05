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

On Linux or macOS use `.venv/bin/python` instead (not tried). Use `--port 9000` to serve on another port.

### Local-only operation

This is the default for a private install. Cloud analysis is off, the server listens on `127.0.0.1` only, the interface loads no external assets, and analysing the bundled samples made no outbound network connection in testing. The Ollama address must be `localhost`, `127.0.0.1` or `::1`, and proxy variables are ignored for it, because the local model receives unredacted text. Package installation and the optional model download need the internet.

### Optional extras

**Semantic embeddings.** The first start with `st` downloads `all-MiniLM-L6-v2` (about 90 MB) from Hugging Face. Later starts find it on disk. Without it, a deterministic hashing embedder is used.

```powershell
.\.venv\Scripts\python.exe -m pip install -e "./backend[semantic]"
```

```powershell
$env:SENTINEL_EMBEDDER="st"; .\.venv\Scripts\python.exe -m sentinel
```

**Local model (Ollama).** Install [Ollama](https://ollama.com), pull the model and keep Ollama running.

```powershell
ollama pull llama3.1:8b
```

**Cloud model (Anthropic).** This costs money. Install the extra, set `ANTHROPIC_API_KEY` in the shell that starts SENTINEL, then in Settings turn off "local only" and allow cloud analysis.

```powershell
.\.venv\Scripts\python.exe -m pip install -e "./backend[cloud]"
```

**Neither model integration has been run against a live model.** Both are tested only against fakes and mocked transports, so treat them as unproven. "Credentials configured (not verified)" in Settings means only that a credential variable exists.

How a model is used and what happens when it fails:

* Only the root cause step uses a model. If both are allowed, routing picks which goes first and the other is the fallback.
* A timeout, error, invalid output or ungrounded answer moves to the next provider, then to the rules result. The report records which provider was used and why.
* Prompts to the cloud pass through pattern-based redaction (credentials, tokens, keys, email and IP addresses, card-like numbers). Service names, host names and other free text are sent as they are, and a pattern can miss a secret. Do not enable cloud analysis for data that must not leave the machine.
* The Anthropic request enables server-side refusal fallbacks, so a declined request may be answered by a different model chosen by Anthropic.

Configuration variables are listed in [.env.example](.env.example).

## Public demo on Cloud Run

The repository includes a [Dockerfile](Dockerfile) for a shared demonstration: each browser gets its own temporary workspace, AI settings are fixed, and nothing is stored durably. It has been built and tested with local Docker; it has not been deployed to Cloud Run from here. Do not upload sensitive logs to a public demo. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

```powershell
docker build -t sentinel:demo .
```

```powershell
docker run --rm -p 8080:8080 sentinel:demo
```

## Public demo on Vercel

[`app.py`](app.py) and [`vercel.json`](vercel.json) serve the same application as one Vercel Python function. Uploads are limited to 4 MB, and storage is temporary and per instance, so results can disappear. A deployment is live at <https://sentinel-incident-triage.vercel.app>; saved results there often go missing between requests. A new report still shows from the analysis response until the page is reloaded; its logs may not. See [docs/VERCEL.md](docs/VERCEL.md).

## Test and benchmark

```powershell
.\.venv\Scripts\python.exe -m pytest backend/tests
```

```powershell
npm --prefix frontend test
```

Lint (from the repository root) and type check (from the `backend` folder), after installing the `lint` extra of `backend/pyproject.toml`:

```powershell
.\.venv\Scripts\python.exe -m ruff check .
```

```powershell
..\.venv\Scripts\python.exe -m mypy
```

Run the benchmark from the `backend` folder:

```powershell
..\.venv\Scripts\python.exe -m sentinel.benchmark --embedder hash
```

### Benchmark method

[`scripts/generate_scenarios.py`](scripts/generate_scenarios.py) writes 7 incidents (about 3,400 log lines): six with a known cause and one with symptoms only. Each has labelled log lines, an expected service and cause, an expected runbook and unrelated distractor runbooks. [`benchmark.py`](backend/sentinel/benchmark.py) runs the rules engine with no model and computes:

| Metric | Definition |
|---|---|
| Root cause accuracy | Share of scenarios where both service and cause type match, or the report is correctly inconclusive |
| Runbook selection accuracy | Share of scenarios whose cited runbooks are exactly the expected one (or none) |
| Critical event precision / recall | Records classed critical, error or warning against lines labelled as incident, averaged per scenario |
| Noise rejection rate | Share of lines labelled as noise that were not classed as signal |
| Citation correctness | Share of remediation steps marked verified whose passage appears at the cited lines in the file |
| Unsupported remediation rate | Share of steps with a command or passage that is not in the cited lines |
| Schema validity | Share of reports that pass strict re-validation from JSON |
| Determinism | Share of scenarios giving identical JSON on a second run in the same process |
| Mean latency | Wall time to read, parse and investigate one scenario once |

### Measured results

One run per embedder on one Windows 11 laptop. Raw output is in [benchmarks/](benchmarks/). Latency varies by machine and run: a later run on the same laptop gave 13 ms and 307 ms, with the other metrics unchanged.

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

**Read these with caution.** The scenarios were written by the same author, alongside the engine, and were used while tuning it. There is no held-out set. The scores show that it behaves as designed on these cases, not how well it generalises to real incidents. Seven scenarios are too few for any statistical claim, and both embedders scoring the same means these cases do not tell them apart. No model was involved.

These latencies exclude the model availability check. In the app, with "use the local model" on (the default) and Ollama not running, each analysis waited about 2 seconds for that check on the test laptop. Turning the setting off brought one sample from 2.14 s to 0.09 s.

Automated tests: 157 backend tests (95% line coverage) and 29 frontend tests. They include fabricated citations, invented commands, edited runbooks, prompt injection inside logs and runbooks, upload validation, hostile input sizes and the public demo's isolation, limits and cleanup.

## Assumptions

* One engineer runs it on their own machine. There is no authentication, so a private install listens on `127.0.0.1` only. The only way to serve other machines is the public demo mode, which separates visitors but does not authenticate them.
* Logs are UTF-8 text. Timestamps without a time zone are read as UTC.
* Runbooks are Markdown with headings such as Diagnosis, Remediation and Verification. Steps are only taken from sections like these.
* Logs and runbooks are untrusted data. Nothing in them is executed, and no command is ever run automatically.
* A verified citation proves a step is really in the runbook. It does not prove the runbook is correct. Every step requires human review.

## Limitations

* Ten failure types are recognised: connection pool, memory, DNS, authentication or certificate, disk, slow query or lock, cache, process crash, rate limit and refused connection. Anything else is reported as inconclusive.
* The Ollama and Anthropic providers are tested against fakes and mocked transports only. Neither has been exercised against a live model.
* Only the 100 busiest services are linked to each other.
* Limits per upload: 20 files, 5 MB per file, 20 MB per request, 100,000 log records.
* Storage is SQLite on local disk, unencrypted. It is not shared between server instances: on a serverless host such as Vercel, a saved result can be missing from the next request, and rate limits are counted per instance.
* Re-verification proves that cited evidence, citations and remediation steps match the sources. It does not re-derive the analysis: a rewritten root cause statement or a different but possible confidence score is not detected.
* The public demo has no authentication. Many valid requests from many addresses can still fill it.

## Credits

[Archivo](https://github.com/Omnibus-Type/Archivo), [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) typefaces (SIL Open Font License) and [Lucide](https://lucide.dev) icons (ISC). All logs and runbooks in `benchmarks/` are synthetic.
