# Deploying SENTINEL to Vercel

A **public hackathon demonstration**: no authentication, temporary storage, rules-based analysis.

**Status:** deployed at <https://sentinel-incident-triage.vercel.app> from `main` with the Vercel CLI on 2026-12-05 (function region `iad1`, no environment variables, no Git connection). Pushes do not deploy by themselves.

On commit `882154f`, 6 of 6 sample runs in a browser showed their report. In 5 of them the stored result could not be loaded and the page showed the copy from the analysis response.

### What was measured on the live URL (commit `1a2a2f0`)

* A scripted check passed 23 of 24 cases. The failing case was an error in the check itself; repeated with a 3.8 MB log, the upload was accepted in 4.0 s.
* **Saved results are unreliable there.** In 10 rounds of the browser requesting one saved investigation's pages in parallel, 20 responses were 404 and 10 were 200, and the missing-workspace notice appeared in 9 rounds. 20 reads made one after another all returned 200. After a burst of load, reads 2, 5 and 8 minutes later all returned 404.
* Not done: the firewall rate limiting rule below, and a recheck after 15 idle minutes without prior load.

Treat the deployment as good for showing one analysis at a time, not for keeping history.

## How it fits Vercel

One project, one Python function. Vercel's [FastAPI support](https://vercel.com/docs/frameworks/backend/fastapi) loads the `app` in [app.py](../app.py); the build command compiles the React interface, and FastAPI serves it with the same routes, headers and API as a local install. The frontend calls relative `/api` paths, so no URL or CORS setting is needed.

```
browser ──► Vercel ──► Python function (app.py)
                       ├─ /          React build (frontend/dist)
                       ├─ /api/*     FastAPI, rules engine
                       └─ /tmp       one SQLite file per visitor, this instance only
```

| File | Purpose |
|---|---|
| `app.py` | entrypoint; always turns the public demo mode on |
| `vercel.json` | FastAPI preset, frontend build, bundled files, 120 s function limit |
| `requirements.txt` | the same pinned versions as the Docker image |
| `.python-version` | Python 3.14 |
| `.vercelignore` | limits what `vercel deploy` uploads from your folder |

## Storage: read this before relying on it

SENTINEL keeps investigations, uploaded logs and runbooks in SQLite. On Vercel only `/tmp` is writable (500 MB), it [belongs to one function instance, and it does not persist](https://vercel.com/docs/functions/runtimes).

* Each browser gets its own temporary database. It is deleted after an hour without use.
* **A result can disappear.** If Vercel answers a later request from another or a new instance, that instance does not have it. This is likely after idle periods, redeploys and under parallel load. It cannot be prevented by configuration.
* SENTINEL says so instead of showing an empty history: a notice appears, and a missing investigation's error explains why. Running the investigation again may take more than one try.
* The demo's analysis response carries the full report. If the next request cannot find it, the report page shows that copy and says so. The copy is held in the page's memory only, so a reload loses it. Logs, runbook sources, status changes and re-verification still need the stored result.
* Rate and concurrency limits are also counted per instance.

For reliable history, workspaces must move to a shared store (for example Redis with an expiry, Turso, or Postgres from the Vercel Marketplace). **None is built.**

## Limits

| | Vercel demo | Private install |
|---|---|---|
| Upload per request | **4 MB in total** | 20 MB |
| Per file | 4 MB | 5 MB |
| Files, log records | 20, 50,000 | 20, 100,000 |
| Uploads or analyses | 10 a minute per address, 2 at once, per instance | no such limit |

Vercel [refuses request bodies over 4.5 MB](https://vercel.com/docs/functions/limitations) and caps responses at the same size. Larger uploads would need direct uploads to object storage, which is **not built**. The log explorer shortens very long messages and traces, and marks them; stored evidence and verification use the full text.

Cost and quota: the Hobby plan has monthly allowances (including 4 hours of active CPU) and [pauses the account's usage when they are exceeded](https://vercel.com/docs/limits/fair-use-guidelines). Check that your use fits Vercel's terms for that plan.

## What works

Bundled samples, log and runbook upload, rules-based analysis, root cause or `inconclusive`, verified citations, remediation checklist, log explorer, analytics, report download and delete, all within the limits and storage behaviour above.

Not available: Ollama (it must run on the same machine), Sentence Transformers, changing AI settings in the interface. Anthropic is off unless you enable it, and has never been run against the live API.

## Project settings

| Setting | Value |
|---|---|
| Framework preset | FastAPI (set by `vercel.json`) |
| Root directory | the repository root (leave empty / `./`) |
| Build command | from `vercel.json`; do not override |
| Output directory, install command | default; do not override |
| Python / Node.js version | 3.14 (from `.python-version`) / 24.x |
| Environment variables | **none required** |

Optional:

| Variable | Effect |
|---|---|
| `SENTINEL_CLOUD_ENABLED=true` and `ANTHROPIC_API_KEY` (mark it *Sensitive*) | visitors' analyses may send redacted evidence to Anthropic, at your cost. Redaction can miss things |
| `SENTINEL_ALLOWED_HOSTS` | only if a custom domain is refused; list every host, including `*.vercel.app` |

## Deploy from your folder

This needs no push to GitHub.

```powershell
npm install --global vercel
```

```powershell
vercel login
```

Run the rest in the repository root. Accept the root directory as `./`.

```powershell
vercel link
```

A preview deployment first (normally behind Vercel sign-in):

```powershell
vercel deploy
```

Then the public one:

```powershell
vercel deploy --prod
```

## Or import the GitHub repository

The repository on GitHub must contain these files, so push them first. Then in Vercel: **Add New → Project → Import** `MrAbhiudaySingh/sentinel-incident-triage`, keep the settings above and deploy. Pushes to `main` then deploy automatically.

## Dashboard steps

1. **Firewall → add a rate limiting rule** (Hobby allows [one](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)): requests whose path starts with `/api/` and method is `POST`; key IP; fixed window 60 s; 20 requests; action 429. Unlike the app's own counters, this applies across instances.
2. **Settings → Deployment Protection:** the production URL must open without a Vercel login, or evaluators cannot use it. Check it in a private window.
3. Add no storage, cron jobs or other integrations.

## Test the deployment

1. Private window: the production URL loads and the sidebar reads "Public demo".
2. `https://YOUR-URL/api/health` returns `"status": "ok"`.
3. Run each bundled sample; *insufficient evidence* must come out inconclusive, the others with a root cause and verified citations.
4. Upload the logs and runbooks from `benchmarks/scenarios/db-pool-exhaustion`.
5. Open that investigation, its logs and a citation. Reload several times, then again after 15 minutes: note whether it is still there.
6. A second private window must not see it.
7. A `.exe` file and a log over 4 MB must be refused. Settings must be disabled.

Also check the function logs for errors, and that the function size shown in the deployment is under 500 MB (about 205 MB in the rehearsal).

## Roll back

In the dashboard open **Deployments**, choose an earlier one and **Promote**, or:

```powershell
vercel rollback
```

## Local development

Unchanged (`python -m sentinel`, see the [README](../README.md#run-it)). `app.py` is only used by Vercel.
