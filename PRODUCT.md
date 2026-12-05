# Product

## Platform

web

## Users

Site reliability and on-call engineers investigating an incident from logs and runbooks, often under
time pressure, sometimes on a phone away from their desk.

## Product Purpose

Turn raw logs and runbooks into an evidence-grounded incident report. The reader must be able to
answer: what happened, which services are affected, what evidence supports it, the probable root
cause, what to do next, and which runbook passage says so.

## Positioning

Every claim links to a log record or an exact runbook line, each citation is re-checked, and the
engine says "inconclusive" rather than guessing. It runs locally; cloud analysis is off by default.

## Operating Context

Upload logs and runbooks, or run a synthetic sample incident. Review the diagnosis, open the cited
lines, work through the remediation checklist by hand, verify, and set the incident status.

## Capabilities and Constraints

* Never executes commands. Logs and runbooks are untrusted data and render as text only.
* Confidence values come from evidence rules; none is shown without one.
* No live monitoring: "service health" can only mean services named in stored incidents.
* Single user, no authentication. The tracked repository stays below 10 MB.

## Brand Commitments

Name: SENTINEL. Calm, plain, operational voice. Light and dark themes. Not a chatbot.

## Evidence on Hand

Seven synthetic benchmark scenarios and whatever the user has investigated locally. There are no
customers, testimonials or production metrics, and none may be invented.

## Product Principles

* Evidence sits next to the claim it supports.
* The next action is visible without hunting.
* Uncertainty and verification failures are stated, never softened.
* Say when information would leave the machine.

## Accessibility & Inclusion

Keyboard operable, visible focus, status as text plus icon and never colour alone, reduced motion
respected, usable at 375 px.
