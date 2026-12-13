# Slice C (read side) — Customer 360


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

**Tested revision:** code under test `d05ea3c`; the class-panel fix landed in `345912c` and was
re-verified there.
**Browser:** Chromium 153, 1440×900. **Entry point:** normal login → Customers → Open Customer 360°.

**API: stubbed at the browser network layer. Backend not booted.** Production bundle driven by
fixtures. This proves the client; it does not prove backend integration. **No write was performed
server-side and this run does not claim one was.** "Persistence after reopen" here means the same
confirmed values render in a fresh browser context after a fresh login — it does not mean a record
was written to a database.

## Four runs

| Run | Principal functions | Purpose |
|---|---|---|
| 1 | `customer.view`, `customer.view_wallets`, `customer.view_transactions`, `notification.view_deliveries` | record depth and exact values |
| 2 | `customer.view` only | restriction is named, never blank or zeroed |
| Reopen | as run 1, **fresh context + fresh login** | values survive a new session |
| Malformed | as run 1, class endpoint returns a bad envelope | payload is refused, not printed |

## Defect found and fixed

`CustomerClassAssignmentPanel` assigned the effective-class response into state without checking
its shape, so any non-conforming payload rendered:

```text
Currently: undefined (undefined)
```

That reads as a real class with no name. An operator scanning the page would take it for the
customer's class. The panel now validates the projection and falls back to
"Unresolved class — no class is in force for this customer". The regression test was confirmed to
**fail** with the old behaviour restored and **pass** with the fix.

## Checks — 17 passed, 0 failed

```text
C360-RECORD-IDENTITY-VISIBLE                      name and reference both rendered
C360-WALLET-BALANCE-EXACT-NAIRA                   NGN ACTIVE ₦157,500.50
C360-TRANSACTIONS-PRESENT-WITH-EXACT-AMOUNT       ₦25,000.00, dated, with direction
C360-CLASS-OF-SERVICE-RESOLVES                    "Currently: Standard Agent (STANDARD) — staff assignment"
C360-NO-UNDEFINED-LEAKS-INTO-TEXT                 no literal "undefined" in the record
C360-NOTIFICATION-HISTORY-PRESENT                 history rendered, internal ids not surfaced
C360-SIMULATION-IS-DISCLOSED                      simulated delivery stated, not hidden
C360-NARROW-CANNOT-SEE-WALLETS                    wallet grid absent without customer.view_wallets
C360-RESTRICTION-IS-NAMED-NOT-BLANK               both panels say "restricted"
C360-RESTRICTED-IS-NOT-ZERO                       restricted ≠ "no wallets recorded"
C360-NARROW-STILL-SEES-RECORD-IDENTITY            permitted depth still rendered
C360-REOPENED-IN-NEW-SESSION-SHOWS-SAME-CONFIRMED-VALUE
C360-REOPENED-SHOWS-HISTORY-ROW                   1 row after reopen
C360-MALFORMED-CLASS-DOES-NOT-PRINT-UNDEFINED
C360-MALFORMED-CLASS-SAYS-UNRESOLVED
NO-UNEXPECTED-CONSOLE-ERRORS
NO-PAGE-ERRORS
```

## Not covered by this slice

Servicing **writes** (status change, class assignment, notification send) are exercised only as far
as their read-side panels. A write journey needs a backend that can persist and refuse; that
journey is **not claimed** here and remains open. Customer 360's existing depth was preserved and
extended, not replaced.

Synthetic data only: invented name, reference, wallet, transaction and masked phone.
