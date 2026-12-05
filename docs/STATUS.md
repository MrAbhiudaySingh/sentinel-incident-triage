# Status

## Done and checked

* Ingestion, grouping, correlation, runbook retrieval, report, verification, persistence and API: covered by automated tests.
* Outbound network: none during sample analysis with the default settings.
* Interface: screens checked in headless Chromium at 1360, 1024 and 375 px, light and dark, for console errors and
  sideways overflow.
* Console redesign: queue selection, arrow keys, severity and service filters, matrix, activity, palette, theme switch,
  status change, citation passage and re-verify driven at 1360 px; drawer navigation and queue-to-case at 375 px.
* Benchmark on 7 synthetic scenarios: see the README.

## Not checked

* The redesigned interface with a screen reader, in Firefox or Safari, or on a physical phone; file upload, report download and delete since the console redesign.
* Frontend lint (none is configured). Python lint and type checks are not configured either: run ad hoc, ruff and
  pyright report existing style and annotation findings.
* Live Ollama and live Anthropic calls (fakes and mocked transports only).
* A fresh install on another machine, and Linux or macOS.
* Real production logs.

## Not built

* Authentication and multi-user use.
* Model assistance for steps other than root cause.
* Failure types beyond the ten listed in the README.
