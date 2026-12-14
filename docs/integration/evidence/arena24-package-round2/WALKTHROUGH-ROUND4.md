# ARENA 24 — Customer 360 continuation round (walkthrough evidence, round 4)

**Revision tested:** HEAD **`1669398adff4aaf51058f434662b4427f44facac`** (short `1669398`),
branch `arena/2e7ff539-monienaija`, status `active`. Local commits only — nothing pushed, merged,
deployed, activated or granted. Base `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`. (The code tested is `1669398`; this
evidence document and its captures were committed immediately after as `01e9e65`.)

**Scope statement (correction).** This round completed **specific C02 / C06 / C09 / C17 changes**
on Customer 360 — not every Customer 360 gap and not the whole package. Implementation, design
conformance and acceptance are reported separately below and must not be conflated:

| Dimension | What it means here |
|---|---|
| **Implementation** | The code change exists and unit tests pass (`tsc --noEmit` clean; jest per suite). |
| **Design conformance** | `FRAME-CONFORMANCE.csv` / overlay entry for the named frame: layout_interaction, api_wiring. |
| **Acceptance** | A real browser drove the real API (no route interception) and observed the stated result. |

A frame can be implemented and not yet accepted; only the rows below marked *driven* have
acceptance evidence.

**Commits under test (all local):**

| Commit | Change |
|---|---|
| `f27bd40` | C17 — lifecycle confirmation renders the exact-effect block (Current/Requested status + "Confirm the consequence…not a refund, reversal or deletion"). |
| `84a9551` | C09 — seventh Customer 360 tab "Access & support". |
| `45ae29e` | Overlay + CSV for C09 and C17. |
| `9fb0e2f` | C06 — "Balance meaning" aside on the Wallets tab. |
| `0299192` | Overlay + CSV: C06 → conforms. |
| `930e3a4` | C02 — at-a-glance strip; tab renamed to "Address evidence" (documentary vs physical verification kept distinct). |
| `1669398` | Overlay + CSV: C17 driven real-backend; C02 → conforms. |

---

## 1. Disposable environment for C17 (why, and that it is isolated)

The persistent local stack (PG :5432, API :3000, web :5184) was **not** mutated. C17 was verified
in a fully separate, disposable stack:

| Component | Persistent local stack | Disposable C17 stack |
|---|---|---|
| Embedded PostgreSQL | `./data/pgdata` :5432 | `./data/pgdata-c17` :5433 (fresh, `initialise()`d) |
| API launcher | :3000 | :3100 (`PORT=3100 DB_PORT=5433`, same `scripts/local-dev-api-server.js`, same safety gates) |
| Admin Web | :5184 | :5185 (`ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:3100`) |
| Fixtures | seeded earlier | `local-dev-seed-11-roles.js` (11 roles) + `local-dev-seed-compliance-support.js` (5 customers, 5 cases, 3 tickets) |

All writes below landed only on :5433. The persistent stack remained read-only throughout this
round.

## 2. C17 — account suspension, full write journey (real backend, disposable stack)

Actor: `operations@monienaija.local` (holds `customer.suspend`, `customer.close`, `customer.activate`;
CUSTOMER_SERVICE does not hold `customer.suspend`, so it is deliberately not the actor).

| Step | Observed |
|---|---|
| Normal navigation | Directory → Open Customer 360 → Amina Abdullahi (`ACTIVE`), Suspend button present |
| Review exact consequence | Dialog "LIFECYCLE CHANGE · Confirm suspended": Current status **Active** / Requested status **Suspended**; "Confirm the consequence. Account suspension restricts operations according to the backend contract. It is not a refund, reversal or deletion." |
| Authorized confirmation | Click **Confirm change** → `PATCH /customers/:id {status:'SUSPENDED'}` succeeds; status banner **SUSPENDED** |
| Persisted / reopened | Returned to directory, row shows **Suspended**; reopened Customer 360 shows **Suspended**; Suspend action no longer offered (Reactivate / Close offered instead) |
| Refusal / recovery | Cancel on a confirmation leaves status unchanged; an invalid transition (`ACTIVE → DRAFT`) is refused **409** at the API; the terminal Close dialog can be cancelled without mutation |

**Result:** C17 is **conforms / wired-write / driven / real-backend**. 0 console errors.
Screenshots: `assets/r4-c17-confirm-dialog.png`, `assets/r4-c17-after-confirm.png`,
`assets/r4-c17-directory-suspended.png`, `assets/r4-c17-reopened-suspended.png`.

## 3. Customer 360 — driven live as OPERATIONS on the disposable stack

| Frame | Result | Screenshot |
|---|---|---|
| C01 | Directory renders 5 synthetic customers; tabs/filters | `assets/r4-c01-directory.png` |
| C02 | Overview: at-a-glance strip (Account / KYC / Next action), Profile overview, KYC, Readiness, Class, Configuration, Tier 3, Registration review, Notifications | `assets/r4-c02-overview.png` |
| C05 | Address evidence tab — documentary vs physical verification distinct sections; honest "not configured" states | `assets/r4-c05-address-evidence.png` |
| C06 | Wallets tab — ledger-derived balance or "Balance unavailable", Balance meaning aside | `assets/r4-c06-wallets.png` |
| C07 | Activity tab — recent transactions, deep link | `assets/r4-c07-activity.png` |
| C09 | Access & support tab — Customer access (containment notice, no PIN visible), Servicing actions | `assets/r4-c09-access-support.png` |
| C17 | Confirmation exact effect + persisted suspension (see §2) | `assets/r4-c17-*.png` |

Tabs confirmed by Playwright: `["Overview","Personal information & contact","Address evidence",
"Wallets","Activity","Institutions","Access & support"]`. 0 console errors.

## 4. Conformance tallies at `1669398`

`python3 scripts/arena24-frame-conformance.py`:

```
layout_interaction: {'not-assessed': 120, 'partial': 32, 'conforms': 16}
api_wiring:         {'not-assessed': 120, 'wired-read': 38, 'wired-write': 10}
browser_acceptance: {'not-driven': 121, 'driven': 47}
evidence_type:      {'none': 121, 'real-backend': 47}
```

## 5. Sanitization

Screenshots show synthetic fixture data only (`*-kyc-00x` references, masked contacts such as
`+234*****1001`, synthetic names). No real customer data, no credentials, no tokens. Source, builds
and unsanitized captures stay in the workspace and are never uploaded.
