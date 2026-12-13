# Slice A adoption — Customer Directory


> **EVIDENCE CLASSIFICATION — corrected 13 December 2026.**
> **Implemented / browser-tested with mocked API; backend integration unverified.**
>
> These runs stubbed the API at the browser network layer. A fresh browser context proves
> *frontend reopening behaviour* — that the client re-reads and re-renders the same confirmed
> values after a new login. It does **not** prove *server persistence*. Nothing in this document
> should be read as evidence that a record survived a write, because no write reached a server.
>
> (The backend was later booted successfully against a disposable database; see
> `docs/integration/arena24/BACKEND-BOOT-HANDOFF.md`. Runs made after that point state their own
> mode explicitly.)

**Revision under test:** `409b73b` (evidence restamped at `55bf2f8`).
**Browser:** Chromium 153, 1440×900. **Entry point:** normal login, then the normal nav.
**API:** stubbed at the browser's network layer; the backend was not booted (it refuses to start
while financial dependencies are unverified). Every check below is about the client.

## The defect this closes

Before: a failed directory read left an empty table body under an "unavailable" alert. An operator
saw zero rows and could not distinguish a broken request from a genuinely empty scope, and there
was no retry inside the result area.

After: three outcomes that cannot be mistaken for each other.

| State | Renders | Screenshot |
|---|---|---|
| Read failed, no previous data | error state, retry inside it, "Customer count unavailable" | `dir-1-failure.png` |
| Read failed, rows already loaded | rows kept, labelled "may be out of date" | `dir-3-stale-rows.png` |
| Read succeeded, nothing matched | empty state, states the search succeeded, names the filters | `dir-4-empty.png`, `dir-5-filtered-empty.png` |

## Checks — 12 passed, 0 failed

```text
FAILURE-RENDERS-ERROR-STATE              title="Customer records unavailable" role=alert
FAILURE-NEVER-RENDERS-EMPTY-STATE        empty state present=false
FAILURE-OFFERS-RETRY                     retry button in error state=true
FAILURE-NEVER-SAYS-ZERO-CUSTOMERS        count label="Customer count unavailable"
RETRY-RECOVERS-TO-ROWS                   2 rows after retry, error state cleared=true
FAILED-REFRESH-KEEPS-ROWS-AND-LABELS-THEM 2 rows kept, alert names staleness
EMPTY-CLAIMS-SUCCESSFUL-READ             description says search completed successfully=true
EMPTY-IS-NOT-A-FAILURE                   error state present=false
EMPTY-COUNTS-AS-ZERO-NOT-UNKNOWN         count label="0 customers"
FILTERED-EMPTY-NAMES-THE-FILTER          filter chips shown: ["Search: “Ngozi”"]
NO-UNEXPECTED-CONSOLE-ERRORS             none; 2 deliberate 500s from injected fixtures
NO-PAGE-ERRORS                           none
```

The two 500 resource messages are the fixtures this run injects on purpose. They are reported
separately rather than filtered away, so the count is visible.

Synthetic data only. Names and references are invented; the phone number is already masked.
