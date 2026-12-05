# Status

## Done and checked

* Ingestion, grouping, correlation, runbook retrieval, report, verification, persistence and API: covered by automated tests.
* Outbound network: none during sample analysis with the default settings.
* Interface: checked in a browser at 1360 px (light and dark) and 375 px; file upload to report checked at the browser pane's default size.
* Benchmark on 7 synthetic scenarios: see the README.

## Not checked

* Live Ollama and live Anthropic calls (fakes and mocked transports only).
* A fresh install on another machine, and Linux or macOS.
* Real production logs.

## Not built

* Authentication and multi-user use.
* Model assistance for steps other than root cause.
* Failure types beyond the ten listed in the README.
