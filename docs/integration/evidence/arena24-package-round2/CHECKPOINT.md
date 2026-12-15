# CHECKPOINT — 2026-12-14

Durable handoff for the next continuation. Workspace is the source of truth; this is the map.

## Revision

- Branch `arena/2e7ff539-monienaija`, status `active`.
- Documentation tip **`3b728b9`** (CURRENT-INDEX at `3dc43b9`; overlay + CSV for C03/C20/C21/C28/M01/U03/C15, plus C05/C07/C08).
- Code revision exercised end-to-end: `6ceedf0` (C15) / `516511b` (C08) / `430271f` (C07) / `0f3e03c` (C05) / `3dc43b9` (C03, C20, C21, C28, M01, U03) were the last code commits driven
  live; every code commit up to `63579a6` was live-driven on the disposable stack.
  The last full jest suite run in one pass was at `aaccac1` (1585 passed); the Customer
  suites were re-run green after each commit this turn (personal-information 31,
  workspace 55, wizard 25, classes 6).
- Base commit of the branch: `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`.
- Local commits only. Nothing pushed, merged, deployed, activated or granted.

## Round-4/5 commits (Customers continuation)

Full ledger (newest first): `7234d8f` · `305561a` · `e260a90` · `b1ba82e` · `fd6f417` ·
`55d1105` · `96ac505` · `ac53b6c` · `86d41a8` · `ab4f125` · `63579a6` · `00999f2` ·
`362f578` · `aaa3cd2` · `1d87a09` · `a12e105` · `096fc94` · `e331cdf` · `836a719` ·
`97d4d55` · `59dd7dc` · `1669398` · `930e3a4` · `0299192` · `9fb0e2f` · `45ae29e` ·
`84a9551` · `f27bd40` → base `aa6e706`.

| Commit | Content |
|---|---|
| `63579a6` | C18/C19 recorded-change panel + Refresh and verify (live, OPERATIONS, disposable) |
| `ab4f125` | C26 identity editor "Metadata is not verification" + Sensitive data handling list |
| `86d41a8` | C28 saved-information confirmation card (live, SUPER_ADMIN, disposable) |
| `ac53b6c` | C22 DRAFT 360 "Saved draft" notice, strip reads Not activated / Not assessed |
| `96ac505` | C10 wizard "Draft context" aside + resume rule |
| `55d1105` | C12 address step "Address data only" note + Save draft & continue label |
| `fd6f417` | C13 identity step "No provider result invented" note |
| `b1ba82e` | C11 contact step "Verify ownership separately" + Saved phone state + label |
| `e260a90` | C23 class create "Catalogue is not assignment" + Review and result aside |
| `305561a` | C29 profile editor "Unsaved local draft" + Current saved name Before/Proposed |
| `7234d8f` | Overlay + regenerated CSV for all ten frames above |
| `5338e02` | F10 reversal review "Independent approval stage" + two-service-steps list |
| `2a48aad` | Overlay + regenerated CSV: F10 |
| `87dcb71` | F14 platform funds "Configuration required" / "Missing is not zero" note |
| `524c498` | Overlay + regenerated CSV: F14 |
| `3ae2fc6` | Overlay note records F14 code SHA |
| `790c1d4` | C03 two-column personal-information composition + first CSS for `.cm-policy-note` (live) |
| `4098ced` | C04 review layout: Before/after + Effect of this action aside (live) |
| `2095bbd` | M01 390px adaptation: summary strip stacks, overflow 45px → 0px (live) |
| `95aba70` | U03 scoped Find a record or workspace destination + nav + 3 jest (live) |
| `e00357c` | Overlay + CSV: C03, C04, M01, U03 — all 33 Customers rows assessed |
| `5502dc2` | C22 saved-draft overview cards (Saved profile / Wallet & operating decision / Activity) |
| `d9cb437` | C22 draft heading + live capture + comparison |
| `7aeba4c` | C14 saved-draft summary reads the verified registration-review contract |
| `949fb42` | Live-backend evidence captures C14/C22/C24–C27/C29 + wizard C10–C13 |
| `ba1eb22` | Overlay C10–C14, C22, C24–C27, C29 — live-driven workflow conformance |
| `0d65546` | C10 wizard Draft-context beside the step form; C11/C14/C27 montages |
| `59ad48b` | Overlay C16 (live assignment persisted) + C23; evidence assets |
| `f9aa66a` | C23 customer-classes styling + two-column config/review; class created live |

**Conformance at `3dc43b9` (168 frames, every axis sums 168):**
layout conforms **41** / partial **31** / not-assessed 96; api_wiring wired-read 44 /
wired-write 28 / not-assessed 96; browser driven 69, not-driven 99;
evidence real-backend 69 / jest 2 / none 97.

**Customer module reconciliation** — see `CUSTOMER-MODULE-RECONCILIATION.md`. All 31 Customers
frames are assessed. After the round at `3dc43b9`: **30 `conforms`**, **1 `partial`** (C04 only —
standalone review route + a server-persisted Reason field `UpdateProfileDto` has no field for).
**31 of 31 are driven live against the real backend**. This round closed C03, C20, C21, C28, M01,
U03 (plus C15 earlier this stream).
Remaining `partial` rows are composition differences (tabs/routes vs standalone frames), not
unbuilt functionality — each carries its exact reason in the overlay.

The `not-assessed 96` are frames with **no overlay entry yet** — a true "not looked at",
not a claim of conformance or non-conformance. **All 31 Customers rows are assessed**
(29 `C*` + U03 + M01). Finance has two assessed frames (F10, F14). Remaining unassessed by
module: Administration 25, Agents 17, Pricing 12, Access 9, Finance 7, Support 8,
Shared states 8, Risk & identity 6, Institutions 4, Customers 0.

**Do not overstate closure.** Every Customer `C*` frame is now *assessed*; most are
`partial` because the implementation keeps a tab/editor inside the existing 360 rather
than a separate titled route, and nine rely on jest rather than a live drive. Live
real-backend drives this round are C18/C19 (OPERATIONS) and C28/C20 (SUPER_ADMIN).

### Disposable environment (owned this session)

- Persistent shared stack (PG :5432, API :3000, web :5184) — **not mutated**, preserved.
  Owned by earlier rounds; leave running.
- Disposable stack owned this turn: embedded PG `./data/pgdata-c17` :5433, API :3100,
  vite :5185 proxying to :3100. Used for C17, C18/C19 and C28 live drives; DB reset after
  each (`update customers set status='ACTIVE' where status='SUSPENDED'`). Safe to stop and
  delete when no longer needed: `pg-run-c17.cjs`, `data/pgdata-c17/`. `pg-run.cjs` is the
  shared persistent runner — do not delete.

## Immediate next steps (for continuation)

1. **Publication is current** — Drive now holds CSV `1vn1aW…` and checkpoint `1n5rIZ…` (both
   public). Next: continue implementing unassessed frames (see step 2).
2. Continue the **168-frame package** module by module. Customers is fully assessed (29/29
   `C*`), Finance has F10. Next Finance frames: F03–F06 (deposit/withdrawal/cash-to-cash
   trace + receipt), F11 (reversal recorded), F14 (Platform funds), F17 (posted transfer
   journal), F19 (failed transfer investigation). Then Agents, Pricing, Institutions,
   Risk & identity, Access, Support, Administration, Shared states.
3. The 99 `not-assessed` frames are the honest remaining surface — do NOT represent the
   assessed subset as the whole 168.
4. For any frame you call "conforms", prefer a real-browser drive on the disposable stack
   (C18/C19/C28 pattern) over a jest-only claim. Keep `remaining_dependency` honest for
   the 8 backend dependencies (#2–#8 in DEPENDENCY-REGISTER.md).

## Verified state of the admin-web app

- `tsc --noEmit` clean after every commit this turn.
- Customer suites green after each change: personal-information 31, workspace 55,
  registration-wizard 25, classes 6. Full suite last green at `aaccac1` (1585 passed) —
  re-run in batches before relying on it; the whole suite in one process OOMs.
- Remaining `not-assessed`: 99 frames with no overlay entry (see counts above). Next
  module in dependency order after Customers: Finance (F03–F06, F11, F14, F17, F19),
  then Agents (G04–G27), Pricing, Institutions, Risk & identity, Access, Support,
  Administration, Shared states.

## Publication (Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`, all public reader)

- **Current CSV (3ae2fc6, includes F10 + F14):** `ARENA24-FRAME-CONFORMANCE-3ae2fc6.csv`
  `1vn1aWZgghKTR8Ld-gYY0Oe3HgDRHQH5J` — https://drive.google.com/file/d/1vn1aWZgghKTR8Ld-gYY0Oe3HgDRHQH5J/view
- **Current checkpoint (e7a5953):** `ARENA24-CHECKPOINT-e7a5953.md`
  `1n5rIZYy9lH6T1QGyge87jSh6ZpOikkEB` — https://drive.google.com/file/d/1n5rIZYy9lH6T1QGyge87jSh6ZpOikkEB/view
- Superseded this turn (renamed + description pointing to current): `SUPERSEDED-STALE(2a48aad)-…csv`
  `1fQa0do55FD92iKwtAPFN5sdcAUDZACrO`; `SUPERSEDED-STALE(0b7baaf)-…md` `1hAMHzg84rgi-eMdlulW-KnoUvx3J6AJQ`;
  earlier `SUPERSEDED-STALE(7234d8f)` CSV `1keHG2…`, `(3d36260)` md `1_xYwQD…`, `(362f578)` CSV
  `13_jekrF…`, `(00999f2)` md `1isXax…`; old Sheets still `SUPERSEDED-STALE`.
- **C28 screenshot:** `r4-c28-saved.png` `1aXAqVM3ZVuBcfxCboVWnM9u-HG37fUMK` —
  https://drive.google.com/file/d/1aXAqVM3ZVuBcfxCboVWnM9u-HG37fUMK/view
- Superseded this turn (renamed + description): CSV `13_jekrFj3dyrI_AapsbJ7sUtrdXzFvjh` →
  `SUPERSEDED-STALE(362f578)…`; checkpoint `1isXaxlt6XtXL-j4x-kVzvuDBkBpS9tHe` →
  `SUPERSEDED-STALE(00999f2)…`.
- Still earlier documents in the folder: WALKTHROUGH-ROUND4 `1yOpHgFQD7vkDXgvVCOGzk-N7-zu4Ibm2`;
  the two old Sheets remain marked `SUPERSEDED-STALE`; C01/C02/C04/C05/C06/C07/C09/C15/C17
  screenshots as listed in the prior checkpoint.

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

### Round-5 publication state (2026-12-14, tip `ae8dbf0`)

Uploaded and made public (folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`):

| Artifact | Drive ID |
|---|---|
| `ARENA24-FRAME-CONFORMANCE-e00357c.csv` | `13pgsgbr4cT9xT8jfGCRIhrV2WiuIKwT6` |
| `ARENA24-CHECKPOINT-a4f52fe.md` | `1o9WRTc_qIqMI3NLACDg8EHvncfpYp4m1` |
| `ARENA24-CUSTOMER-RECONCILIATION-a4f52fe.md` | `1JZNg1uz5adJKV4-fJrHIAW-tD2ofYDp_` |

**Still pending upload** (hit the per-reply Drive upload limit; retry next turn):
`ARENA24-CURRENT-INDEX.md`, `r4-u03-search.png`, `r4-m01-390.png`, and the four
`*-approved-vs-implemented.png` montages (c03, c04, m01, u03). All are staged in
`google_drive/publish/`. Do NOT treat this checkpoint as fully published until those land.

### Upload queue as of `e7c7e6e` (retry next reply; Drive rate-limits per reply)

Staged in `google_drive/publish/`, NOT yet uploaded:

- `ARENA24-FRAME-CONFORMANCE-f9aa66a.csv`
- `ARENA24-CHECKPOINT-2e4143a.md`
- `ARENA24-CUSTOMER-RECONCILIATION-2e4143a.md`
- `ARENA24-CURRENT-INDEX.md` (version at `e7c7e6e`)
- montages: `c04-`, `m01-`, `u03-`, `c11-`, `c14-`, `c22-`, `c23-`, `c27-approved-vs-implemented.png`
- assets: `r4-c22-draft.png`, `r4-c23-configuration.png`, `r4-c14-summary-live.png`,
  `r4-c27-phone-verified.png`, `r4-c16-class-assigned.png`

Previously published this round (public): CURRENT-INDEX `1NG6x8ts1-Lh1ZCNXs4MPJ2HTBcQbwgYj`,
r4-u03-search `1ZEHPJjMLsD1dW7K9wFnrXphvzRJouNkK`, r4-m01-390 `1tLGS3sPXS3NN3MYAMmJajfR6gOad84vn`,
c03 montage `13sKcxeo8uepLGBdPNL20ppb2NkgLwhIK`.
Earlier public: CSV-e00357c `13pgsgbr4cT9xT8jfGCRIhrV2WiuIKwT6`, CHECKPOINT-a4f52fe
`1o9WRTc_qIqMI3NLACDg8EHvncfpYp4m1`, RECONCILIATION-a4f52fe `1JZNg1uz5adJKV4-fJrHIAW-tD2ofYDp_`.

**Flush rule:** upload in batches of ≤4 per reply until the queue is empty, then record the final
IDs here and re-upload this CHECKPOINT once more so the IDs are inside it.

## Revision b7af0f8 (current tested code) — supersedes af1ab86 as the current revision
- Code: b7af0f8 (G07 activation layout to frame). Earlier: 1ebf073 (G06 review detail + G07 browser acceptance), 88ff459 / 87b8902 / 5faf485 / 1063f13 (G05 and API chain).
- Tests: 66/66 across 8 Agent suites on b7af0f8.
- Browser acceptance: G06-G07-WALKTHROUGH.md (run 74618); API refusals and repeat activation: G06-API-REFUSALS.sh.txt.
- Frame comparisons: G05-G06-G07-FRAME-COMPARISON.md. Lifecycle: LIFECYCLE-APPROVAL-ACTIVATION.md.
- Publication: PUBLICATION-b7af0f8.md and CURRENT-INDEX.md (Drive: ARENA24-CURRENT-INDEX-b7af0f8, ARENA24-PUBLICATION-b7af0f8).
- Still open: Pricing and Administration; notification management; support-ticket Jest run; /tmp/g03-live.cjs scoped check; C04 Reason persistence (contract proposal only); staff WebAuthn, groups/bulk, provider activation (unavailable, not enabled).

## Continuation note: Pricing P06/P07 (commit b0dd467)
- Added `CommercialApplyPanel` (approved commercial change list, apply via commercial execute route, applied only when the approval re-reads as CONSUMED) and mounted it in `CommercialRulesScreen`.
- Unit tests `apps/admin-web/__tests__/commercial-apply-panel.test.tsx`: 4/4 pass. `tsc --noEmit` exit 0.
- Not yet done: live browser run against 5185 with a disposable approved fee change (maker/checker sessions), P06/P07 captures, publication. Tracked as open.
- Documentation tip remains `bbb3dcd`; tested code for this slice is `b0dd467` (unit-level only).

## Continuation checkpoint (round 11)
- Code: `63ee6e2` (N12 authority-status tab, tests 1/1 and notification suites 74/74 green, tsc 0). Crosswalk overlay updated for P06 (partial), P07 (partial), N12 (partial); `--check` passes.
- Activation by a non-SUPER_ADMIN principal in the browser: already proven in run 74618 section C (AGENT_NETWORK_MANAGER, which holds `agent.activate`, double-clicked "Activate approved Agent"; one ACTIVE Agent). Reused, not re-run.
- Identity-level maker/checker: not provable with the supported roles (FINANCE_PREPARER lacks APPROVE; FINANCE_CONTROLLER lacks INITIATE). Recorded as limit in P06 walkthrough.
- Not started: Pricing P10–P14 (limits), P15 (reopened applied fee version, partly covered by P06 readback), P16 (limit profile configuration), P17–P19 editors, P20–P21 details; Administration N02–N11, N13–N25.
- Notification backend already present: customer preview/confirm (`src/admin/admin-customer-notification.controller.ts`), registry events/templates/changes (`notification-registry.controller.ts`), provider status and test-send (`admin-notification-provider.controller.ts`), deliveries (`admin-notification.controller.ts`). No agent or staff messaging endpoint exists; those rows remain closed.
- Next: P10–P14 limits from frames, then notification N13/N14 (customer preview/result via Customer 360 is the only supported send), N02/N03/N04 review against existing tabs.

## Checkpoint: notification administration round (HEAD 6a1c7a0)

Commits in this round (local only; no push, merge, grant or provider activation):

| Commit | Change |
| --- | --- |
| 5c585e1 | index capture rows (prior round) |
| 0e65090 | notification slice reconciliation (prior round) |
| da71dfd | N03 SMS template maker/checker/executor chain evidence |
| 6962a73 | N03 evidence: corrected submit button label |
| 5b1df8a | crosswalk: N03 partial; N05/N06/N15/N16 API-only chain rows |
| 91eb1b4 | fix: template channel request only for events with that channel (EMAIL 400 on SMS-only customer.staff_message) |
| 69e5ac2 | delivery inspector: simulated label for console-prefixed references (inferred) |
| 6a1c7a0 | crosswalk: N02, N07, N09, N10, N25 browser read-only rows |

Tests run in this round: `tsc --noEmit` exit 0 (admin-web, after 91eb1b4 and 69e5ac2); Jest notification suites 74/74 (after 91eb1b4); 44/44 on the deliveries and channel suites (after 69e5ac2); crosswalk `--check` passes.

Not repeated: the Arena 21 authorization matrix and duplicate-confirm evidence (code unchanged; see CUSTOMER-SEND-BROWSER-RUN.md).

Open dependencies: executor and approver were the same FINANCE_CONTROLLER session (second controller password not in workspace); N04/N21–N24 Email template chain not driven; N08/N20 provider proposal chain not driven; N11 controlled test-send not exercised; Agent/staff messaging depends on Arena 22 PR #115 (draft, ungranted).

## Continuation note (2026-12-15, after 7fba028)

Done this round:
- `5017ce8`: delivery inspector N10 layout. Browser-checked on the persisted SENT SMS row (badge "Accepted by provider", receipt card "Device receipt: Not verified", simulated label once). FINANCE_CONTROLLER: permission banner (notification.view_deliveries function missing; FUNCTION_MISSING), no delivery reads. Institution-scope predicate not exercised. API: FINANCE_CONTROLLER 403 FUNCTION_MISSING; SUPER_ADMIN 200. Outcome suite 8/8.
- N17–N19 read-back: `9de46009-…` REJECTED on the server, actor FINANCE_CONTROLLER, 04:21:46Z. Browser reload shows REJECTED with only Inspect. EMAIL still `enabled: false`, configuration version 2. Recorded in `EVENT-CONFIGURATION-CHAIN.md` (`7b3b621`) and `assets/n19-approvals-readback.png`.
- Repository index: provider link present in HEAD (`93848ee`). Captures for f24bc84 linked (`7fba028`).
- Drive: live index `1jA7K79…` updated in place (04:34:47Z), now carrying the captures section. Captures uploaded and shared (reader, anyone with link, not discoverable): N23 `1rmOVlj…`, N20 `1QXYVJ…`, N11 SMS `1S4QsZ…`, N11 EMAIL refused `1Iyf-q…`. `1tsSXJQq…` and the live index show anyone-reader, discovery off.

Not done (next, in order):
1. Layout comparisons for read-only and API-only N-rows (N02, N05–N07, N09, N15, N16, N25), with material differences implemented as "implemented deviation—pending owner review" where no approval exists.
2. Pricing P10–P21 (P12–P21 not assessed; P10, P11 partial). Implement supported workflows.
3. Administration remaining rows, then Support, Risk, Institution and shared-state frames against the 168-frame crosswalk.
4. N04 round-2 per-call codes still not captured in-browser. N04 round-2 chain doc sharing: confirmed under `1tsSXJQq…` only.
5. Finish P07 and G05 rendered comparisons.
6. Publish totals for all 168 frames.

Untracked and not to be committed: `google_drive/`, `pg-*.cjs`.

## N25 attempt history (implemented)

- Contract source: `GET /internal/notifications/deliveries/:id` (`NotificationOperationsService.deliveryDetail`). It returns `attempts[]` (attemptNumber, status, sanitized reason, claimed/started/finished), `retry` (manualRetrySupported, automaticRetryState) and `provider` (projectionScope, channel, available; provider identity and lifecycle only when the API returns them to the principal).
- Client: `getDeliveryDetail` plus `parseDeliveryDetail` (`services/notification-delivery-detail.ts`). Parser tests: 5/5. Outcome suite: 8/8.
- UI: "Attempt history" card beside the receipt boundary, with loading, unavailable and empty states. Missing provider identity shows "Not returned by this view"; the card states that destinations, bodies, lease tokens and raw provider errors are not returned.
- Browser (SUPER_ADMIN, real backend): detail GET 200; one ACCEPTED attempt; provider `console`; manual retry "Not supported by this API"; no writes. Screenshot `assets/n25-attempt-history-live.png`.
- Not done: FINANCE_CONTROLLER path for this card (the list is refused before a detail request is made).
- Open: N02 and N09 rendered comparisons not yet implemented in this turn.

## Continuation note (after 1572667 / badd13b)

- `4118436`: N02 events table overflow fixed. Legacy `min-width:1250px` in `notification-redesign.css` lowered to 880px; fixed column widths. Browser at 1440px: scrollWidth 1058 = clientWidth 1058.
- `1572667`: N02 filter round trip. Filter "funding" survives Inspect → Close (3 of 33). Inspect is a read-only drawer.
- `badd13b`: P10 recorded as partial, browser-driven read-only on the real backend. Deviations: per-row Assignments action, limit configuration proposal button, search by profile name, Status column clipped at 1440px, single SYSTEM profile seeded.
- Next: P11 (Limit assignments), P12 (usage & reservations), P13 (review), P14 (recorded). Browser-run each against `LimitAssignmentScreen.tsx`; record mutations or missing lookup contracts. Then Drive index update to the latest HEAD, plus the still-missing provider link in the repository index.
- Pending: Drive live index `1jA7K79…` needs in-place update to HEAD; `1eZU5…` stays superseded.

## Continuation note (after 1ab57a4)

- `5a6dedb`: P10 code. Fit profile table at 1440px (scroll 748 = client 748); page search on code and name (no server search exists); per-row Assignments deep link seeds the profile filter; governed "Limit configuration proposal" entry opens the existing limit-rule drawer. FINANCE_PREPARER: enabled, drawer opens, no submit. SUPER_ADMIN: disabled with reason. Jest 176/176 (commercial, limit, structured), tsc 0.
- `1ab57a4`: `P10-LIMIT-CATALOGUE-IMPLEMENTATION.md`, three sanitised captures, overlay P10 row, CSV `--check` 0.
- Open: P11–P14 browser runs (assignment review, detail/actions, save, reopen, refusals). Drive upload of P10 captures and the index batch (repository index and live Drive copy) are pending.
- Open dependency: server-side profile-name search needs a `name`/`search` query parameter on `GET /internal/limit-profiles`.
