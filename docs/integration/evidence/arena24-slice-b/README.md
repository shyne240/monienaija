# Slice B — Institution and Agent directories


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

**Tested revision:** `87160ac` for the code under test; the failed-refresh fix and alert spacing
landed in `2564ad6` and were re-verified there.
**Browser:** Chromium 153, 1440×900. **Entry point:** normal login, normal navigation.
**Principal:** role `INSTITUTION_ADMIN` + `AGENT_NETWORK_MANAGER`, holding
`institution.view`, `institution.manage`, `institution.attribution.view`, `agent.view`,
`agent.create`, `agent.activate`, `agent.suspend`.

**API: stubbed at the browser network layer. Backend not booted.** This is a production frontend
bundle driven by fixtures. It proves the client. It does not prove backend integration or
persistence, and nothing below claims it does.

## The defect worth reading about

The institution directory's `load()` cleared `rows` on *any* failure. On a refresh, that threw away
a list the operator was already reading and replaced it with "could not be loaded". Losing
confirmed data is worse than showing it with a caveat. `rows === null` now means only "no
successful read has happened yet", and only that state renders the blocking error.

This was found by driving the real bundle, not by a unit test — the unit tests all passed both
before and after.

## Checks — 19 passed, 0 failed

| Check | Result |
|---|---|
| INST-FAILURE-RENDERS-ERROR-STATE | title="Institutions could not be loaded", role=alert |
| INST-FAILURE-OFFERS-RETRY | retry present |
| INST-FAILURE-DRAWS-NO-EMPTY-TABLE | no table on a failed first read |
| INST-FAILURE-NOT-EMPTY-STATE | empty state absent |
| INST-RETRY-RECOVERS-ROWS | 2 rows after retry |
| INST-STATUS-DISTINGUISHES-AUTHORITY | APPROVED → operational authority; REGISTERED → none |
| INST-MISSING-EVIDENCE-IS-NAMED | "Regulator not recorded", "No evidence reference recorded" |
| INST-FAILED-REFRESH-KEEPS-ROWS | 2 rows kept, labelled stale |
| INST-FILTERED-EMPTY-NAMES-THE-FILTER | Search term named |
| INST-EMPTY-CLAIMS-SUCCESSFUL-READ | description says the read succeeded |
| AGENT-FAILURE-RENDERS-ERROR-STATE | title="Agent records could not be loaded" |
| AGENT-FAILURE-OFFERS-RETRY | retry present |
| AGENT-FAILURE-SHOWS-NO-ROWS | 0 rows, no empty state |
| AGENT-RETRY-RECOVERS-ROWS | 2 rows after retry |
| AGENT-UNNAMED-IS-LABELLED-NOT-GUESSED | unnamed Agent shows "Not recorded" |
| AGENT-FAILED-REFRESH-KEEPS-ROWS | 2 rows kept, labelled stale |
| AGENT-EMPTY-CLAIMS-SUCCESSFUL-READ | empty state says the read succeeded |
| NO-UNEXPECTED-CONSOLE-ERRORS | none; 4 deliberate 500s from injected fixtures |
| NO-PAGE-ERRORS | none |

## Screenshots

`inst-1-failure`, `inst-2-populated`, `inst-3-stale-rows`, `inst-4-filtered-empty`,
`agent-1-failure`, `agent-2-populated`, `agent-3-stale-rows`, `agent-4-empty`.

Synthetic data only. Institution and Agent names are invented; evidence references are fake.
