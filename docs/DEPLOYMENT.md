# Deploying SENTINEL to Google Cloud Run

This describes a **public hackathon demonstration**. It is not a production deployment: there is no authentication, nothing is stored durably, and it runs as a single instance.

**What has been checked:** the image was built and exercised locally with Docker on Windows (1 CPU, 1 GB, read-only filesystem). **No `gcloud` command in this document has been run**, and nothing has been deployed.

## Architecture

One container. FastAPI serves the API under `/api` and the built React app from the same origin, so there is no CORS or frontend URL configuration.

```
browser ──HTTPS──► Cloud Run front end ──► container :$PORT
                                           ├─ /            built React app
                                           ├─ /api/*       FastAPI, rules engine
                                           └─ /tmp/sentinel  one SQLite file per visitor (in memory, temporary)
                                                 optional, off by default ──► Anthropic API
```

| | Private install (`python -m sentinel`) | Public demo (`SENTINEL_PUBLIC_DEMO=true`, set in the image) |
|---|---|---|
| Listens on | `127.0.0.1:8000` | `0.0.0.0:$PORT` (8080 if unset) |
| Data | one database on your disk | a separate database per browser, deleted when idle |
| AI settings | editable in Settings | fixed by the operator, read-only for visitors |
| Ollama | optional, this computer | not available |

## What works in the deployed demo

| Feature | Deployed |
|---|---|
| Upload logs and runbooks, run bundled samples | yes |
| Rules-based analysis, root cause or `inconclusive` | yes |
| Verified runbook citations and remediation checklist, re-verify | yes |
| Log explorer, analytics, JSON report, delete | yes, within your own workspace |
| Retrieval embeddings | deterministic hashing embedder only |
| Sentence Transformers (`semantic` extra) | no, not in the image |
| Ollama local model | no |
| Anthropic cloud model | only if the operator turns it on (below). Never run against the live API |
| Changing AI settings from the interface | no |

## Storage limitations

Cloud Run's filesystem lives in instance memory. **Nothing survives** a new revision, a restart or a scale to zero, and SQLite here gives no durable persistence.

* Each browser gets a random cookie and its own database under `/tmp/sentinel/sessions`.
* A workspace is created only when valid input is about to be stored; refused requests leave nothing behind.
* A workspace is deleted after 1 hour without a request. When the process starts, any older ones are removed.
* Limits: 40 MB per workspace (checked before each upload), 100 workspaces, 200 MB in total. Over a limit, the least recently used workspace is deleted, but never one that is being written or was used in the last 60 seconds; if nothing can be freed, new uploads get `503`.
* Idle files are removed when the next request arrives. There is no background cleaner.
* Run **one instance** (`--max-instances 1`). With more, a visitor's requests can reach an instance that does not have their data. Cloud Run may briefly run a second instance, and a redeploy empties everything.

If you later need durable data, move the storage layer to a managed database (for example Cloud SQL for PostgreSQL) and add authentication first. Neither is built. Do not mount a Cloud Storage bucket as a home for the SQLite file: it does not provide the locking SQLite needs.

## Security assumptions

* **There is no authentication.** Anyone with the URL can use the demo. The workspace cookie keeps visitors apart; whoever holds the cookie holds that workspace.
* Tell visitors to upload synthetic or non-sensitive data only. The upload form says so. Files are held unencrypted by SENTINEL on the instance until the workspace expires.
* Limits: 6 MB per request, 5 MB per file, 20 files, 50,000 log records; 10 uploads or analyses per minute per client address; 2 analyses at once (others get `503` with `Retry-After`); 600 API requests per minute per client.
* The client address is the last `X-Forwarded-For` entry, which Cloud Run appends. Behind an extra load balancer or proxy this would be the proxy, and limits would be shared.
* Limits are held in memory. They slow abuse; they do not stop a distributed flood or someone who fills the 100 workspaces from many addresses.
* Accepted hosts are `*.run.app`, `localhost` and `127.0.0.1`. Writes must come from the same origin when a browser sends one.
* The application writes no access log and logs server errors by type only, so uploaded text does not reach its logs. **Cloud Run keeps its own request logs, including URLs**, so log-explorer search terms appear there.
* Nothing from logs or runbooks is executed. No remediation command is ever run.
* The image runs as an unprivileged user and contains no secrets.
* Python versions are pinned in `backend/requirements-deploy.txt`; Node packages by `package-lock.json`. Base images use moving tags (`python:3.14-slim`, `node:24-slim`), so rebuilds are not byte-identical.

## Configuration

Set in the [Dockerfile](../Dockerfile); override with `--update-env-vars`. No variable is required to run the demo.

| Variable | In the image | Purpose |
|---|---|---|
| `PORT` | 8080 | set by Cloud Run |
| `SENTINEL_PUBLIC_DEMO` | `true` | public demo behaviour. With `false` the server listens on loopback only and is unreachable from outside the container |
| `SENTINEL_DB_PATH` | `/tmp/sentinel/sentinel.db` | its folder holds the temporary workspaces |
| `SENTINEL_ALLOWED_HOSTS` | `localhost,127.0.0.1,*.run.app` | add a custom domain here |
| `SENTINEL_MAX_REQUEST_BYTES`, `SENTINEL_MAX_LOG_RECORDS` | 6291456, 50000 | upload limits |
| `SENTINEL_EMBEDDER` | `hash` | no model download |
| `SENTINEL_CLOUD_ENABLED` | off | operator switch for Anthropic |
| `SENTINEL_MODEL_TIMEOUT_S` | 30 | per model attempt; there is one retry |
| `ANTHROPIC_API_KEY` | never in the image | from Secret Manager |

Other limits (`SENTINEL_WORKSPACE_TTL_S`, `SENTINEL_MAX_SESSIONS`, `SENTINEL_MAX_SESSION_BYTES`, `SENTINEL_MAX_TOTAL_BYTES`, `SENTINEL_ANALYSES_PER_MINUTE`, `SENTINEL_MAX_CONCURRENT_ANALYSES`) are defined in [config.py](../backend/sentinel/config.py).

## Local development

Unchanged: see the [README](../README.md#run-it).

## Docker build and local test

From the repository root:

```powershell
docker build -t sentinel:demo .
```

```powershell
docker run --rm -p 8080:8080 --memory 1g --cpus 1 --read-only --tmpfs /tmp sentinel:demo
```

Open http://localhost:8080, or check health from another terminal:

```powershell
Invoke-RestMethod http://localhost:8080/api/health
```

Measured on that setup: about 224 MiB of memory in use after the test uploads (peak not recorded); a 4.3 MB log written to be expensive took 17 s; shutdown on `docker stop` took under 2 s with exit code 0. Cloud Run hardware will differ.

## Google Cloud prerequisites

Cloud Run, Cloud Build and Artifact Registry need a project **with billing enabled** and can incur charges. Set a budget alert first.

1. Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install).
2. Sign in and choose the project.

```powershell
gcloud auth login
```

```powershell
gcloud config set project YOUR_PROJECT_ID
```

3. Enable the services.

```powershell
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
```

## Deploy

From the repository root. `--source .` builds the Dockerfile with Cloud Build; [.gcloudignore](../.gcloudignore) limits what is uploaded.

```powershell
gcloud run deploy sentinel --source . --region asia-south1 --allow-unauthenticated --port 8080 --memory 1Gi --cpu 1 --concurrency 20 --min-instances 0 --max-instances 1 --timeout 120
```

`--allow-unauthenticated` makes the demo public. Some organisation policies forbid it. Change `--region` to suit you. If the first deploy fails with a permission error from Cloud Build, follow the role named in the message.

The default TCP startup probe is enough. `GET /api/health` is available for uptime checks. Do not use paths ending in `z`, which Cloud Run reserves.

## Optional: Anthropic

This costs money for **every visitor's analysis**, and sends redacted evidence from their uploads to Anthropic. Redaction is pattern based and can miss things. Set a spend limit in the Anthropic Console, and tell visitors. This path has only been tested with fakes.

1. Create a secret named `anthropic-api-key` in Secret Manager (the Console avoids leaving the key in shell history), and give the service's runtime service account the *Secret Manager Secret Accessor* role on it.
2. Attach it and turn the switch on.

```powershell
gcloud run services update sentinel --region asia-south1 --update-env-vars SENTINEL_CLOUD_ENABLED=true --update-secrets ANTHROPIC_API_KEY=anthropic-api-key:latest
```

Without a key, or if a call fails, analysis falls back to the rules engine and the report says so. Settings shows "credentials configured (not verified)" when a key variable exists; no test call is made.

To turn it off again:

```powershell
gcloud run services update sentinel --region asia-south1 --update-env-vars SENTINEL_CLOUD_ENABLED=false --remove-secrets ANTHROPIC_API_KEY
```

## Ollama

Not supported on Cloud Run. SENTINEL only talks to Ollama on the same machine, because prompts to it are not redacted, and the image contains no Ollama or model weights. Use a private install for local models.

## Test the deployed service

1. Open the service URL. The sidebar should read "Public demo".
2. Run a bundled sample from Overview. Expect a root cause with verified citations; *insufficient evidence* should come out inconclusive.
3. Upload the files in `benchmarks/scenarios/db-pool-exhaustion` (logs and runbooks).
4. Open the URL in a private window: it must show no investigations.
5. In Settings the switches must be disabled.
6. Try a `.exe` file and a log over 5 MB: both must be refused.

```powershell
Invoke-RestMethod https://YOUR-SERVICE-URL/api/health
```

## Update, roll back, remove

Update by running the deploy command again. To go back:

```powershell
gcloud run revisions list --service sentinel --region asia-south1
```

```powershell
gcloud run services update-traffic sentinel --region asia-south1 --to-revisions REVISION_NAME=100
```

After a rollback, new deploys receive no traffic until you run:

```powershell
gcloud run services update-traffic sentinel --region asia-south1 --to-latest
```

Remove the demo when the event is over (this does not delete built images in Artifact Registry):

```powershell
gcloud run services delete sentinel --region asia-south1
```
