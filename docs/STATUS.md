# Status

## Done and checked

* Ingestion, grouping, correlation, runbook retrieval, report, verification, persistence and API: covered by automated tests.
* Outbound network: none during sample analysis with the default settings.
* Public demo image: built with Docker on Windows and run with 1 CPU, 1 GB and a read-only filesystem. Health, page,
  uploads, all seven samples, citations, visitor isolation, refusals, concurrency limit and shutdown were exercised;
  the interface was checked at 375 px and desktop width with no console errors.
* Interface: screens checked in headless Chromium at 1360, 1024 and 375 px, light and dark, for console errors and
  sideways overflow; main interactions driven at 1360 px light and 375 px dark.
* Benchmark on 7 synthetic scenarios: see the README.

* Vercel entrypoint: rehearsed in a Linux Python 3.14 container with the pinned versions and only the files that would be
  uploaded (about 205 MB installed). Samples, upload, exact citations, refusals and a near-limit upload were exercised.

## Not checked

* A real Vercel build or deployment, including whether results survive between requests there.

* The redesigned interface with a screen reader, in Firefox or Safari, or on a physical phone; file upload since the redesign.
* Frontend lint (none is configured). Python lint and type checks are not configured either: run ad hoc, ruff and
  pyright report existing style and annotation findings.
* Live Ollama and live Anthropic calls (fakes and mocked transports only).
* A fresh install on another machine, and Linux or macOS.
* Real production logs.
* Any `gcloud` command or a running Cloud Run service. Nothing has been deployed.

## Not built

* Authentication, accounts and durable shared storage.
* Model assistance for steps other than root cause.
* Failure types beyond the ten listed in the README.
