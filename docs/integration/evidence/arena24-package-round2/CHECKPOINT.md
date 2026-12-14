# CHECKPOINT — 2026-12-14

Durable handoff for the next continuation. Workspace is the source of truth; this is the map.

## Revision

- Branch `arena/2e7ff539-monienaija`, status `active`.
- HEAD **`e108628`**. Local commits only. Nothing pushed, merged, deployed or activated.
- Base commit of the branch: `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`.

## Verified state of the admin-web app

- `tsc --noEmit` clean.
- **Full jest suite: 149 passed / 1 skipped suites, 1585 passed, 0 failed, 7 skipped tests.**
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

## Open items carried forward

1. **`PendingFundingApprovalsQueue` dead branch.** The `funding-inbox-detail` drawer is gated on
   `inspectedItem`, which is only ever set to `null`. It and its "Proceed to Checker Decision" button
   are unreachable. Two tests were rewritten to the reachable path; the branch itself was NOT
   deleted, because removing it is a product decision. Either wire it up or remove it.
2. **P05 is now wired** (`2dc8c9d`) into the authoring drawer's review step. It is deliberately NOT in
   the checker inbox: that payload carries proposed values only, so CURRENT cannot be populated there
   without inventing it. If the inbox should carry the diff, the backend needs to expose the saved
   rule's current values in the approval response.
3. **Remaining frames by module** — see `docs/integration/arena24/APPROVED-PACKAGE-INVENTORY.md`
   for the full 168-row status. Customers (C02–C29), Agents (G02–G27), Finance (F03–F06, F08–F14,
   F17, F19), Risk & identity (K02–K10), Administration (N02–N25, W01–W12), Support (S02–S10),
   Institutions (I02–I05), transactions, and shared states X01–X08 (components already exist and
   satisfy those frames — no rebuild needed).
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

## Environment notes

- Playwright: `LD_LIBRARY_PATH=/tmp/al2023/lib node <script>`, `executablePath:'/tmp/chromium'`,
  `args:['--no-sandbox']`. `/tmp` is outside the workspace and session-scoped.
- Nav sections are `section-home`, `section-servicing`, `section-support`, `section-agents`,
  `section-institutions`, `section-money`, `section-finance`, `section-commercial`,
  `section-compliance`, `section-platform`. Groups are collapsed by default — click the section
  before the item, or the item is not visible.
- Credentials: `<role>@monienaija.local` / `MonieNaija_<ROLE>_123!`.
- No `psql` binary in the sandbox; probe the API over HTTP instead.
