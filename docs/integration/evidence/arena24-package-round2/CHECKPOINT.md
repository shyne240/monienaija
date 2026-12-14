# CHECKPOINT — 2026-12-14

Durable handoff for the next continuation. Workspace is the source of truth; this is the map.

## Revision

- Branch `arena/2e7ff539-monienaija`, status `active`.
- HEAD **`362f578138d3d7c1db187eda34c0ccb57c476739`** (short `362f578`). Local commits only.
  Nothing pushed, merged, deployed, activated or granted.
- Base commit of the branch: `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`.

## Round-4 commits (Customer 360 continuation)

| Commit | Content |
|---|---|
| `f27bd40` | C17 lifecycle confirm dialog renders the exact effect (Current/Requested status + "Confirm the consequence…not a refund, reversal or deletion") |
| `84a9551` | C09 "Access & support" seventh Customer 360 tab |
| `45ae29e` | Overlay + CSV for C09 and C17 |
| `9fb0e2f` | C06 "Balance meaning" aside on the Wallets tab |
| `0299192` | Overlay + CSV: C06 → conforms |
| `930e3a4` | C02 at-a-glance strip; tab renamed "Address evidence" (documentary vs physical verification kept distinct) |
| `1669398` | Overlay + CSV: C17 driven real-backend (disposable stack); C02 → conforms |
| `59dd7dc` | C16 Proposed-assignment review block (current class / requested class / pricing & limit effect / no default limits note) |
| `97d4d55` | C04 Before-and-after table in the profile editor + effect note |
| `836a719` | C15 Customer classes search, status filter, Dependency checklist, "Configuration is not eligibility" |
| `096fc94` | C14 Saved-draft summary status rows + "What happens next" note |
| `a12e105` | Overlay + CSV: C14 |
| `1d87a09` | C24/C25 contact + address editors state saving is not verification |
| `aaa3cd2` | C27 phone challenge "No fabricated proof" note |
| `362f578` | Overlay + CSV: C24, C25, C27 |

Conformance at `362f578`: layout conforms 17 / partial 38 / not-assessed 113; api_wiring wired-read
39 / wired-write 15 / not-wired 1 / not-assessed 113; browser driven 49; evidence real-backend 49 /
jest 5 / none 114.

**Drive publication blocker (this turn):** the Drive connector refused further file uploads with
`file_transfer_failed — Merge is rate-limiting file uploads` after the first 11 uploads this turn
(walkthrough, CSV, CHECKPOINT, and C02/C17 screenshots succeeded and were made public). The
remaining r4 screenshots (C01, C05, C06, C07, C09, plus C04/C15) are staged in
`google_drive/publish/` and await a later turn to upload. Evidence links already live:
WALKTHROUGH-ROUND4 `1yOpHgFQD7vkDXgvVCOGzk-N7-zu4Ibm2`, CSV `11KTw2MCjEhET5BuNCaUffxGP1muUYF2H`,
CHECKPOINT `1isXaxlt6XtXL-j4x-kVzvuDBkBpS9tHe`.

Round-4 evidence: `WALKTHROUGH-ROUND4.md`; sanitized captures `assets/r4-*.png`.

### Disposable environment used for C17 write verification

Persistent local stack (PG :5432, API :3000, web :5184) was **not** mutated. C17 was driven on an
isolated stack: embedded PG `./data/pgdata-c17` :5433, API :3100, vite :5185 proxying to :3100.
C17 verified: Suspend → exact-effect dialog → Confirm → SUSPENDED shown → directory row Suspended →
reopened SUSPENDED → Suspend no longer offered; cancel/refusal paths hold; invalid transition 409.

## Verified state of the admin-web app

- `tsc --noEmit` clean.
- **Full jest suite: 149 passed / 1 skipped suites, 1585 passed, 0 failed, 7 skipped tests.**
  Re-run in six batches after the `197b1df`/`b1c65c7`/`aaccac1` changes (all green).
  Run with `npx jest --runInBand` in batches (the whole suite in one process OOMs).

## Commits landed this round

| Commit | Content |
|---|---|
| `9b44ba8` | Scope corrected to the 168-frame package; both CSVs committed as derivation source |
| `5875fa7` | Banking navigated: function-gated, not omitted; fixed fixtures and a real crash |
| `fc71721` | Navigation follows configured functions, not role labels |
| `c7de4c5` | P01/P02/P08–P11 commercial chrome |
| `86d8f4b` | P05 CURRENT/PROPOSED diff table |
| `fbdcba7` | P04 four-stage workflow strip |
| `fb4f502` | F07 ledger & reversals |
| `f5ac28e` | S01 support inbox |
| `36b7033` | N01 notification administration |
| `081d552` | C01 customer directory + `PageHeader.breadcrumb` |
| `4608fae` | I01 institution directory (scope measured against the running API) |
| `3726bf1` | F01/F02 transaction investigation; corrected a mis-scoped rename |
| `a2ba31c` | K01 KYC assessment review |
| `e973018` | G01 agent network; fixed a screen with no `<h1>` |
| `95e71eb` | Crosswalk updated with round-2 frames |
| `2b5d4a5` | Round-2 evidence extended |
| `ee9db87` | Breadcrumbs on 18 more screens; suite-wide green |
| `2dc8c9d` | P05 diff wired into the maker review step; fixed a UTC/WAT label contradiction |
| `2d95153` | Crumb + `<h1>` coverage verified across all 32 destinations |
| `e108628` | S02 — internal-note vs customer-reply stated where the operator writes |
| `a302968` | Removed the unreachable funding-detail drawer (dead UI) |
| `d52c3a6` | S02 checkpoint commit |
| `197b1df` | Fixed the class-of-service reassignment form layout in Customer 360 |
| `b56e65a` | Customer workflow evidence + sanitized captures |
| `b1c65c7` | Agent record summary — the G02 three leading facts |
| `f2959aa` | Tracker overlay for G02/G03 |
| `560ad81` | Per-frame conformance tracker (4 axes) + dependency register #2–#8 |
| `aaccac1` | Fixed the Chart of Accounts Balance clipping in Ledger & reversals |
| `5530bea` | Tracker overlay for F07/F08/F09/F12/F13 driven live |
| `11a69f4` | Finance investigation/ledger/reconciliation evidence at `aaccac1` |

## Open items carried forward

1. **Funding-detail drawer RESOLVED.** The `funding-inbox-detail` drawer was redundant — every field
   is on the reachable `AgentFundingDetail` path, which also carries the verification panel and the
   two-step approve-then-execute framing. Removed (`a302968`): drawer block, `inspectedItem`/
   `handoffCopiedId` state, `buildHandoffJson`, four styles, and the `WorkspaceDrawer` import
   (1022 → 825 lines). Re-verified live (Inspect details still opens the C2 detail).
2. **P05 is now wired** (`2dc8c9d`) into the authoring drawer's review step. It is deliberately NOT in
   the checker inbox: that payload carries proposed values only, so CURRENT cannot be populated there
   without inventing it. If the inbox should carry the diff, the backend needs to expose the saved
   rule's current values in the approval response.
3. **Remaining frames by module** — see `docs/integration/arena24/FRAME-CONFORMANCE.csv` for the
   per-frame four-axis tracker and the round-2 evidence files for what was driven. Customers
   (C02–C29), Agents (G02–G27), Finance (F03–F06, F08–F14, F17, F19), Risk & identity (K02–K10),
   Administration (N02–N25, W01–W12), Support (S02–S10), Institutions (I02–I05), transactions, and
   shared states X01–X08 (components already exist and satisfy those frames — no rebuild needed).
4. **Backend/authority dependencies #2–#8** in the inventory. Each is currently an honest
   unavailable state. Do not invent contracts.

## Invariants to preserve

- Findings must be **measured, not asserted**. The institution-scope claim was proven by calling the
  same endpoint as two principals (SUPER_ADMIN → 3 rows, OPERATIONS → 0 rows).
- A role label is not an entitlement. Only keep a role gate where the **server** enforces it
  (`workforce.role.assign|revoke` → `SUPER_ADMIN`; `approvalsInbox` → FINANCE_CONTROLLER).
- Do not copy a frame's warning onto a screen where it is false in the other direction (see F01: the
  paginated list screen genuinely lists, so "no global listing" does not belong there).
- `tsc` does not catch missing `<h1>`, broken flex layout or silent CSS selector misses. Verify live.
- CSS imported only by an unused component never loads; the rendering screen must import it.

## Evidence already published (Drive, Anyone-with-link Viewer)

Round-2 folder: `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`
Under Slice D folder: `1W9NLtnIDcTKG9d9Apzq23PTtGp4Aq9Bz`

Anonymous verification from this sandbox is **not possible** — outbound access is allowlisted to
github.com, codeload.github.com, api.github.com, registry.npmjs.org, pypi.org and
files.pythonhosted.org, so a `curl` to drive.google.com returns 000. The permission grant itself is
confirmed by the API response (`anyone / reader`).

## Seeding note

`scripts/local-dev-seed-compliance-support.js` (guard `LOCAL_DEV_SEED_CONFIRM=disposable-local-database`)
created 5 synthetic customers, 5 compliance/fraud cases and 3 support tickets in the disposable DB;
the customer workflow (C01 → C02 → C03 → C05) was then driven against those real rows.

## Environment notes

- Playwright: `LD_LIBRARY_PATH=/tmp/al2023/lib node <script>`, `executablePath:'/tmp/chromium'`,
  `args:['--no-sandbox']`. `/tmp` is outside the workspace and session-scoped.
- Nav sections are `section-home`, `section-servicing`, `section-support`, `section-agents`,
  `section-institutions`, `section-money`, `section-finance`, `section-commercial`,
  `section-compliance`, `section-platform`. Groups are collapsed by default — click the section
  before the item, or the item is not visible.
- Credentials: `<role>@monienaija.local` / `MonieNaija_<ROLE>_123!`.
- No `psql` binary in the sandbox; probe the API over HTTP instead.
