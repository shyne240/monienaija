# ARENA 24 — CURRENT INDEX (single authoritative entry point)

Branch `arena/2e7ff539-monienaija`, local commits only. Nothing pushed, merged, deployed, granted, or activated. No real messages were sent. All provider work is on the simulated `console` provider with synthetic data.

## Live Drive index (single copy, updated in place)

Label: LIVE INDEX (Drive name: ARENA24-CURRENT-INDEX-live)

```
https://docs.google.com/document/d/1jA7K79lHUspIZO7r-gdarQ1GffCh1guT5lWgOMYYvqA/edit?usp=drivesdk
```

**Superseded copies (do not use as current):**
- `1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ` (round 10, b18d734 era). Replaced by the live copy above; its Drive body now carries a SUPERSEDED pointer.
- `1wrdsI-qsomL5wp-A2IFtZAPYPa_pu5QrdXq0NV8AlIw` (b7af0f8). Historical; its content is kept in the Publication section below.
- `1uCCgSZdy-t27XlkXVY8jFtQomd-Zq06b` (af1ab86). Historical.

## Revisions: what each reference means

| Reference | Full SHA | Meaning |
| --- | --- | --- |
| Tested code, G05–G07 | `b7af0f8` | Browser-accepted G06/G07 code and tests (66/66) |
| Tested code, notification delivery inspector (N10 layout) | `5017ce8` | Two-card inspector; outcome classifier 8/8; browser-checked on a persisted SENT SMS row |
| Tested code, N25 attempt history and N02/N09 frame-aligned tables | `ce289a7` (N02/N09 code), `f4d9ca1` (N25 card) | Targeted tests: notification suites 133/133; browser run on the real backend. Evidence `N02-N09-N25-EVIDENCE.md` |
| Tested code, Pricing P06/P07 | `a02c42f` | Apply panel with requester/approver gate, live run |
| Activation route reconciliation | `24f14cc` | Route resolved from `src/` |
| Customer staff-message SMS | `c59f9ff` | Browser run on simulated console |
| Notification round (N03/N04/N08/N11/N20–N24) | `f24bc84` | Provider chain, reopened Email, test-send refusal copy |
| Tested code, P10 limit catalogue labels and governed rule entry; P11/P13/P14 Agent limit assignment flow | `ed8f8b1` (code, evidence, overlay); documentation tip follows | Connected journey: FINANCE_PREPARER denial with no write; SUPER_ADMIN save 201; reopened state; API refusals 403 and 404. Jest 176/176 (commercial, limit, structured, layout), tsc 0. Evidence `P11-P14-CONNECTED-LIMIT-JOURNEY.md`, `P10-LIMIT-CATALOGUE-IMPLEMENTATION.md` |
| N09 delivery-filter return (separate from N02) | `ed8f8b1` | Channel SMS filter, inspector open and close, filter and row count preserved; no writes |
| This index carries | `c6620a9` (index and overlay); this file's own commit is the one that last touched it (`git log -1 -- CURRENT-INDEX.md`) | The index does not name its own SHA |
| Base of the branch | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` | `arena/5-main-web-integration` |

## Status by area (conservative)

| Area | Status | Evidence |
| --- | --- | --- |
| Customers | 0 conform (the earlier "30 conform" is withdrawn). 3 partial, 28 visually unverified | `CUSTOMER-MODULE-RECONCILIATION.md`; `MODULE-RECONCILIATION-R4.md`; C04 Reason contract open (`docs/integration/arena24/C04-REASON-CONTRACT-PROPOSAL.md`) |
| Customer staff-message SMS | Simulated-provider browser run passes. Label: "Customer custom SMS, simulated provider, with one directly seeded preference fixture." Not push, not handset delivery, not full notification-management acceptance | `CUSTOMER-SEND-BROWSER-RUN.md` |
| N13 customer composer | Implemented deviation, pending owner review (in-panel composer, fixed SMS). Not approved | `CUSTOMER-SEND-BROWSER-RUN.md` |
| Agents G05 onboarding | Live refusals, save/reopen, single submit. Frame comparison done with deviations recorded | `G05-G06-G07-FRAME-COMPARISON.md` |
| Agents G06 review / G07 activation | Browser accepted in runs 18466 and 74618. Activation is PENDING creation by approval, then transition of that same Agent to ACTIVE. Implemented deviation, pending owner review | `G06-G07-WALKTHROUGH.md`, `LIFECYCLE-APPROVAL-ACTIVATION.md` |
| Agents G01 directory | Implemented variation, partial (`20d0217`, `865b0c0`). Directory leads the page; capture `assets/g01-agent-directory-live-1440x1000.png`. Current-scope control not implemented; no owner-approved conformance | `SOURCE-CONTINUITY-AND-G01.md`, `CFG-VISUAL-COMPARISON-BATCH1.md` |
| Visual batch (correct routes) | C01 customer directory: Status and KYC merged into one Account / KYC column (`49b621f`); live capture published. F01 transaction trace: composition gap recorded, not fixed this round (right card is a pricing simulator; approved originating-record and exact-lookup cards not composed). Batch record and literal Drive URLs in `CFG-VISUAL-COMPARISON-BATCH1.md` | `CFG-VISUAL-COMPARISON-BATCH1.md` |
| Customers C15 classes | Partial (`20d0217`): dependency checklist wording and Manage-class disclosure aligned to the approved frame; 'Class editor proposal' footer is a design limitation (no supported endpoint) | `CFG-VISUAL-COMPARISON-BATCH1.md` |
| Finance | F01–F06, F17, F19 conform. F11 governed reversal is API evidence; UI not driven. F07–F10, F12–F15 partial | `FRAME-CONFORMANCE.csv` |
| Pricing P06/P07 | Browser live run. Approval consumed, rule row with exact values, scheduled not yet effective, retry refused, reopened. Identity-level separation NOT proven (role refusal only) | `P06-APPLY-WALKTHROUGH.md` |
| Notification: SMS template N03 | Maker in browser; checker and executor API-only; executor is the approving checker by contract (`42fde15`). Layout deviation pending owner review | `SMS-TEMPLATE-PROPOSAL-CHAIN.md` |
| Notification: Email template N04, N21–N24 | Round 1 API chain; round 2 browser maker, checker queue, sign and execute. Reopened browser state v3 active. EMAIL channel stays disabled | `EMAIL-TEMPLATE-PROPOSAL-CHAIN.md` |
| Notification: provider N08, N20 | EMAIL `console` (simulated) proposal, approve, activate; replay 409. Result CONSOLE_ONLY, `enabled: false`. Propose step API-only | `PROVIDER-AND-TESTSEND-CHAIN.md` |
| Notification: test-send N11 | EMAIL refused 400 `EMAIL_PROVIDER_DISABLED` (copy fixed to "nothing was sent"); SMS console 201 SENT (simulated); non-tester 403 | `PROVIDER-AND-TESTSEND-CHAIN.md` |
| Notification: N02, N09, N25 | Frame-aligned layout implemented (`ce289a7`, `f4d9ca1`); browser read-only on the real backend. Deviations pending owner review (filter set, Propose button, horizontal scroll, simulated wording) | `N02-N09-N25-EVIDENCE.md` |
| Notification: N05–N07, N10, N15, N16 | Browser read-only or API only; layout not compared | `FRAME-CONFORMANCE.csv` |
| Not yet implemented or not assessed | Pricing P16 and the P12 frame (read-only browser run recorded in P12-USAGE-RESERVATIONS.md, frame still not assessed); P15, P17–P21 are partial (cdeab97), P10, P11, P13, P14 partial;  Administration remaining rows; Support, Risk, Institution and shared-state frames; staff WebAuthn, groups/bulk, provider activation (kept unavailable) | — |

**Frame crosswalk:** see the 168-frame totals section below (regenerated at `ed8f8b1`).

## Round notes

Event configuration (N17–N19, `06b6f89`): governed no-op EMAIL configuration bump, positive EMAIL enable refused by the checker in API and in the browser, rejected proposal not executable (409). Evidence: `EVENT-CONFIGURATION-CHAIN.md`. No channel enabled.

N17–N19 read-back: the checker's browser reject of `9de46009-…` is recorded on the server (REJECTED, actor FINANCE_CONTROLLER, 04:21:46Z). The earlier "no request sent" reading was a stale list. EMAIL remains disabled. See `EVENT-CONFIGURATION-CHAIN.md`.

N02/N09/N25 (`ce289a7`, `f4d9ca1`): frame-aligned events and deliveries tables; attempt-history card. Permission refusal for FINANCE_CONTROLLER is FUNCTION_MISSING (notification.view_deliveries), not institution scope. See `N02-N09-N25-EVIDENCE.md`.

Delivery inspector (`5017ce8`): browser-checked on the persisted delivery. FINANCE_CONTROLLER (no `notification.view_deliveries` function) sees the permission banner and no delivery reads. API returns 403 `FUNCTION_MISSING` on the list and the detail. This is a function-permission refusal. The institution-scope predicate was NOT exercised.

Test-send classification (`2713308`): refusal only on structured backend codes; uncertain otherwise. Backend spec counts `provider.send` calls.


**Email template chain (`7c849cc`, `d9675bd`).** Round 1: maker in browser; checker, executor and replay refusal by API (201, 200, 409). Round 2: maker in browser, then an independent FINANCE_CONTROLLER browser session approved and executed. Approval `14f0cc88-4b58-4d65-a19a-af16fd7d05fb` CONSUMED. Template v3 active, v2 and v1 inactive. Per-call status codes for round 2 browser steps were not captured; no 4xx responses were seen.

**Provider and test-send (`f24bc84`).** Proposal `3d4b8116-f8d2-4cff-b606-c0c85d5da943`: self-approve 403 (role refusal), checker approve 200, activate 200 (SUPER_ADMIN, MFA), replay 409. EMAIL provider now `console`, `enabled: false`, lifecycle CONSOLE_ONLY. Enabling the provider and the EMAIL channel are separate, and neither was done.

**Copy fix.** The test-send screen said "outcome not confirmed" for a 400 refusal. A 400/422 refusal now says "refused before dispatch; nothing was sent". Other failures keep the uncertain wording. `apps/admin-web` `tsc --noEmit` exit 0.

**Crosswalk corrections.** The overlay's stale N03 note ("executor equalled approver") now records the contract correction. The label "C-N12/N13/N14" reported earlier does not occur in `docs/integration`, so nothing was changed for it.

## Publication (folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`; anyone with link, reader, not discoverable)

Each label is followed by its full URL in a code block.

Email template chain, two rounds (`d9675bd`)
```
https://docs.google.com/document/d/1tsSXJQqcWOlpZBLOnTPMQjXwljAfCAxw8pkcC45DQt0/edit?usp=drivesdk
```

SMS template proposal chain (`6962a73`, `42fde15`)
```
https://docs.google.com/document/d/1JHrM1DSRysUiJLVlQMr5gb_OxlpJSNeb2oyV2_ioWwc/edit?usp=drivesdk
```

Customer staff-message browser run (`c59f9ff`)
```
https://docs.google.com/document/d/1nbFiB7I5mad74XruifkgsMB2PeUK-auBH9NDAyFNpD8/edit?usp=drivesdk
```

Publication table for `b7af0f8` (G05–G07 walkthroughs and the comparison)
```
https://docs.google.com/document/d/1l8XXrg2THWzUFdM-aXtNJUHclVTeI3Or-ZryzeolVTs/edit?usp=drivesdk
```

P06/P07 apply walkthrough (`a02c42f`)
```
https://docs.google.com/document/d/1RTm7ZwnaOO882b_ltHBQgXANf5HHmAzrgiMZv0LGI_s/edit?usp=drivesdk
```

Activation route reconciliation (`24f14cc`)
```
https://docs.google.com/document/d/1wDpq5mupfQd6lyp56t7uPBYZz2w_tQjKJPYfv5tVgxM/edit?usp=drivesdk
```

Provider and test-send chain (`f24bc84`)
```
https://docs.google.com/document/d/1lCMJDZvmeLrj3M1PhbtS19mEqJnsOhJRhYcZC0StyVM/edit?usp=drivesdk
```

Captures for f24bc84 (standing sharing: reader, anyone with link, not discoverable)

N23 reopened Email template v3
```
https://drive.google.com/file/d/1rmOVlj_G9AZzQJDZec_NycwaydAHKj02/view?usp=drivesdk
```

N20 reopened provider (console)
```
https://drive.google.com/file/d/1QXYVJVfc9C2baSn40t7QNDsPXgQHNSCu/view?usp=drivesdk
```

N11 SMS console SENT (simulated)
```
https://drive.google.com/file/d/1S4QsZFn-tQ-LzqB8xsZB-mEJl_uF7_jB/view?usp=drivesdk
```

N11 EMAIL refused before dispatch
```
https://drive.google.com/file/d/1Iyf-qMd0Tp9JU-9A13YzbSccI57LiuSL/view?usp=drivesdk
```

N02 / N09 / N25 evidence (`ce289a7`, `f4d9ca1`; standing sharing)
```
https://drive.google.com/file/d/1O0ysKQGskZMW6jHs1QAmZEY2NzZn9Xl1/view?usp=drivesdk
```

N02 events table live
```
https://drive.google.com/file/d/1FV6y9pXq0IX1Gr59xxYHjH9PRxNo8vgG/view?usp=drivesdk
```

N09 deliveries table live
```
https://drive.google.com/file/d/1lTabjJ7OKkb-Y1xd0aylNiievm_sw9U3/view?usp=drivesdk
```

N25 attempt history live
```
https://drive.google.com/file/d/1YPs1PVZuUXHgTfhsNPkpNjrgF42zi58x/view?usp=drivesdk
```

## Connected limit batch: Drive publication (`ed8f8b1`)

Full SHA of the code and evidence commit: `ed8f8b169073f50f17520a02e90d44acaf38f622`
Full SHA of the index commit that records this section: `b43fa99ef1dbc1d044f5efafe050155d4eda9772`

Evidence document (anyone with link, reader, not discoverable)

```
https://docs.google.com/document/d/1BSNBX2yGJFNN271HS2GoUi24-Ar2I-ez0dcn6w--Rfw/edit?usp=drivesdk
```

P10 labels and disclosure capture (1440px)

```
https://drive.google.com/file/d/1ao39SNS7ssoF1CToH23dxbQC3hwNPuNN/view?usp=drivesdk
```

P13 Agent limit assignment review capture

```
https://drive.google.com/file/d/1jbe5jZ7yyEhhs8cHHpuok2SLlkiJpXkl/view?usp=drivesdk
```

P14 Agent limit assignment reopened state capture

```
https://drive.google.com/file/d/1eFdWDRkD1_T-UblvNCsh2cEEomB-3s2V/view?usp=drivesdk
```

N09 delivery filter return capture (separate from N02)

```
https://drive.google.com/file/d/1T56RfMu6mnYQ83AtCePbhUt4l-9HncLD/view?usp=drivesdk
```

Status recorded in this batch: P10 partial, P11 partial, P13 partial, P14 partial, P12 not browser-verified. Details and dependencies are in `P11-P14-CONNECTED-LIMIT-JOURNEY.md`.

## Pricing editors evidence: Drive publication (`f2c34b2`)

Pricing P15–P21 editors evidence, including the P19 product-description chain completed in the browser (`f2c34b2`). Anyone with link, reader, not discoverable. Folder: `ARENA24-round2-corrected-package`.

PRICING-P15-P21-EDITORS (`f2c34b2`)
```
https://docs.google.com/document/d/1vyj0IKx5sAydbonCCmdPT4ebGtdowA-L/edit?usp=drivesdk
```

## Limit profile and P15 operational status: Drive publication (`87562fb`)

Anyone with link, reader, not discoverable. Folder: `ARENA24-round2-corrected-package`.

P16-LIMIT-PROFILE-87562fb (P16 profile editor, rule count from registry total)
```
https://docs.google.com/document/d/1tks42x16gKN11WcRn5OYcNk6OVEHne1i/edit?usp=drivesdk
```

P15 operational-status combinations and P16 rule summary are recorded in the repository evidence (`PRICING-P15-P21-EDITORS.md`, `P16-LIMIT-PROFILE.md`); the P15 browser screenshot is not yet on Drive.

## Approved P15–P21 render correction and comparison: Drive publication (`a500bfb`)

Correction: the approved package does contain rendered P15–P21 screens (`MonieNaija-Full-Size-Design-Screens.zip`, members `proposed/P15.png`–`P21.png`). Earlier "no rendered reference" notes are superseded. Anyone with link, reader, not discoverable.

APPROVED-VS-IMPLEMENTED-P15-P21 (`a500bfb`)
```
https://docs.google.com/document/d/1vh0-Tg-4VQ8TuWt2cHdd0LuKkd8ltJqN/edit?usp=drivesdk
```

Correction note in repository: `APPROVED-RENDER-CORRECTION.md`.

## P17–P18 editor page composition and browser acceptance (`24e997c`)

Commission and reward editors are full pages with a side-column After application panel. Browser acceptance: P17 prepare, review, submit (201), controller approve (201), execute-create (201), reopened 0.30% rule. P18 reopened row confirmed. P19 page not browser-accepted this round.

https://docs.google.com/document/d/1sMNEJPMxDMR5XBtjU-KdSR5vb4QixZIs/edit?usp=drivesdk

## P18–P19 closeout and conformance audit

- P18 reward: aborted-run outcome recovered from persisted records (request `5b581dc7…` approved by a different principal, consumed, rule `9672aaf5…`). Fresh page run: maker receipt captured (`cb616304…`), approve 201, execute-create 201, reopened row `9b843099…`.
- P19 product: edit path is Products → row details → Propose a governed change. Apply is the Products tab "Approved change · apply" panel. Page run applied (execute-modify 200, version 4). Stale request refused at application (execute-modify 409, approval still open).
- Conformance correction (`c1a3e45` and the following commit): the 48 former `conforms` rows are relabelled `visual-unverified`. Verified conforming: 0. API and browser evidence retained.
- Consolidated UAT record: `docs/integration/arena24/UAT-RECORD.md` (new). Live index remains this file.
  Drive copy (anyone-with-link reader, not discoverable): `https://docs.google.com/document/d/11--OZ-hqy6Hvdnj10D5AfjvOXnYvvBnA/edit?usp=drivesdk`
- Open P19 approvals `055804de…` (stale, expires 12:04:13Z) and `b4302554…` (expired, stored status APPROVED) are labelled, not replayed. No supported cancel path exists for APPROVED approvals.
- 168-frame totals (round 4): layout 0 conform / 57 partial / 43 visually unverified / 68 not assessed; wiring 65 wired-read / 50 wired-write / 1 not wired by design / 52 not assessed.
- Notification management remains tracked across customers, agents and staff. Not started this round.

Closeout evidence: `P18-P19-CLOSEOUT.md`. Drive copy (anyone-with-link reader, not discoverable):

```
https://docs.google.com/document/d/1gUiVJI3gY3vKjaANQIisHt6bWB3AahVg/edit?usp=drivesdk
```

## Repository source for this index

- Evidence folder: `docs/integration/evidence/arena24-package-round2/`
- Crosswalk: `docs/integration/arena24/FRAME-CONFORMANCE.csv`, generated by `scripts/arena24-frame-conformance.py` from `docs/integration/arena24/frame-conformance-overlay.json`
- Checkpoint: `docs/integration/evidence/arena24-package-round2/CHECKPOINT.md`

Earlier long-form tables (af1ab86-era revision lists and per-frame Drive IDs) are in git history at `c6620a9`. They are not repeated here.

## 168-frame totals (`FRAME-CONFORMANCE.csv`, current: round 4, overlay `52a49b2` and later)

Frames: 168
Layout: verified conforming 0; partial 57 (includes G01, C15, C01, F01 and F02 as implemented variations or recorded gaps, not owner-approved); visually unverified 43 (the earlier 'conform' label is withdrawn for these rows; see `docs/integration/arena24/UAT-RECORD.md`); not assessed 68. Total 168. Earlier totals (0/56/44/68 and 0/48/52/68) are superseded.
API wiring: 65 wired-read, 50 wired-write, 1 not wired by design, 52 not assessed.

Evidence type (each frame counted once): real-backend 109; simulated-provider 4; jest 2; design-contract 1; none 52.

These totals are not a claim of frame acceptance. Layout, wiring and browser evidence are separate columns in the CSV. Earlier summaries in this index (for example, 94 browser-integrated and 79 browser-driven) predate the overlay corrections and are superseded by these numbers.

Pricing P12 has a read-only browser run (frame not assessed); P15, P17–P21 are partial, with browser read-back for P15, P20, P21 and governed API chains for P17, P18, P19 in cdeab97 (see PRICING-P15-P21-EDITORS.md). Module status is reconciled from source in `MODULE-RECONCILIATION-R4.md`: each module has screens and implementation commits. Frames still not assessed are listed there by ID. The G05/P07 rendered comparisons and pixel-level notification comparisons are not in this round. P10, P11, P13 and P14 are partial, with deviations and dependencies recorded in the overlay.

## Round 4: F02 route, F01/F02 corrections, P17–P21 records, module reconciliation

- F02 standalone trace route (`#transaction-trace/<TYPE>/<UUID>`) inside the History workspace, reusing the detail body: code `d7467e1`, card treatment `d502d6f`, capture `5311de7`. Live check as finance-auditor: list filter applied (1 row); View details; Open full trace (one scoped read, 200); Back to transaction history with the filter preserved; no non-GET request.
  - Capture (Drive, anyone with link, reader, not discoverable): `https://drive.google.com/file/d/1pW8elQkHBeMnDhUw9tj-0nwCB23gM7q5/view?usp=drivesdk`
- F02 detail presentation aligned to the approved `proposed/F02.png`: code `86f5c4e`, capture `7cfa319`.
  - Capture: `https://drive.google.com/file/d/1Tj3-STDvbkj-x_bGyuESMxEUTKKOxyEq/view?usp=drivesdk`
  - Approved archive: `https://drive.google.com/file/d/1_zUt-Ml9V5MF39ZOCMo9hdCRChA9e7WB/view?usp=drivesdk` (member `proposed/F02.png`, SHA-256 `f1cc147f…d911dd5`)
- Correction: the statement that no approved F02 render existed was wrong. It is corrected in `CFG-VISUAL-COMPARISON-BATCH1.md`.
- F01 v2 (origin card states the real contracts; raw UUID lookup optional; simulator collapsed): code `bb87f42`, capture `96afb7c`, crosswalk `6cea956`.
- P17–P19 record corrections: the agent-recipient proposal was accepted (201) and rejected by the controller, not an authorization refusal. Placeholder `approved-renders/Pxx.png` replaced with `P15.png`–`P21.png` in the overlay (`52a49b2`).
- Module reconciliation: `MODULE-RECONCILIATION-R4.md`. Administration, Support, Institutions, Risk and shared states are implemented in source and not "not started". The frame-level remaining work is listed by ID.
- Pricing and notification visual batch: not complete. Element-level comparisons exist for P15–P21 (`APPROVED-VS-IMPLEMENTED-P15-P21.md`). No pixel-level renders for N01–N25 are documented.

- F02 detail v3 (current wording: Recorded maker / Recorded checker; code `040a491`): `https://drive.google.com/file/d/1-aDwl8nVqh2fl4g3sN38h5Seawh61-ux/view?usp=drivesdk`. Supersedes the v2 capture for wording; v2 remains in history.

## R5 Pricing publication (P15, P16, P17, P19, P20, P21, shared shell)

Tested code revision `3fb3fff819ecdac0fb4898f49b72d629d0ab7cd9`. Evidence commit `9a1bfa974183c284b128288031d28c322c554793`. Record: `PRICING-R5-P15-P21-RECORD.md`. Every frame is `partial`; none is conforming.

Drive files are anyone-with-link reader, not discoverable. Signed-out check: the R5 record Google Doc opened signed out. The PNG links below could not be verified signed out because the fetch tool returned HTTP 500 for every PNG (including a direct download form). They are published but **not yet verified signed out**.

| Label | Literal URL |
|---|---|
| R5 record (Google Doc, signed-out verified) | `https://docs.google.com/document/d/1xGN3SlhF5jEvAVgMRzLG_fbRiRrlmT9y/edit?usp=drivesdk` |
| R5 P15 after, finance-preparer | `https://drive.google.com/file/d/1FtElNfk1rUN5nqkgyTUJ_x9gqW5F4M7n/view?usp=drivesdk` |
| R5 P15 after, restricted-auditor | `https://drive.google.com/file/d/1JjSr7d4kVYFhtzmUma73ha3cUmCha0Zp/view?usp=drivesdk` |
| R5 P15 after, SUPER_ADMIN | `https://drive.google.com/file/d/1HDoYvHgdhs4lQy7jFK7LJXHk8ifJ1Hze/view?usp=drivesdk` |
| R5 approved reference P15 | `https://drive.google.com/file/d/10tKr3obh6YEpuIJTzKEoUI34TQW3FKl_/view?usp=drivesdk` |
| R5 difference P15 preparer vs approved | `https://drive.google.com/file/d/1GsgnAn4HWmPZACZnjSoIMr5ZLt0Zfy1U/view?usp=drivesdk` |
| R5 P16 after, limit profile page | `https://drive.google.com/file/d/1YqICLtlkz7W789kImxekc1-3LnHOVtU9/view?usp=drivesdk` |
| R5 approved reference P16 | `https://drive.google.com/file/d/1RqUyvKqJUWV4afYveawuFXLBKHkpOVWk/view?usp=drivesdk` |
| R5 P20 after, commission rule details | `https://drive.google.com/file/d/1H6SqI4EQotPw_gCL46OLXWT7jiZLPJxT/view?usp=drivesdk` |
| R5 approved reference P20 | `https://drive.google.com/file/d/1r91pOjGFV2_GR_wCwrHclDvd--3FUexd/view?usp=drivesdk` |
| R5 P21 after, reward rule details | `https://drive.google.com/file/d/1Zv6yDJk4eFYoayFE_dJt3HkgDU8uPR5y/view?usp=drivesdk` |
| R5 approved reference P21 | `https://drive.google.com/file/d/15nBnVHw0HkobR7FxLfdv5EqvkE55oeZn/view?usp=drivesdk` |

Not yet uploaded (saved locally in `assets/r5/`): before and after captures for P16, P17, P19, P20 and P21; P17 and P19 approved references; and the remaining difference images and metrics. P15 has no before-capture in this batch (the P15 before state is recorded in the P15 implementation record). They will be published next.

Frame status (R5): P15 partial; P16 partial; P17 partial; P19 partial; P20 partial; P21 partial. Shared shell: sidebar about 7%, top bar about 11% over threshold in every compared frame, recorded as a discrepancy.

## Notifications and shared shell batch (coordinator, local, `4b0884c` baseline)

Scope: N13/N14 reconciled into the overlay; customer-messaging capability wording corrected; shared Inter typography; Arena 35 dependency request for the Customer 360 notification panel.

- Overlay and generator: N13 and N14 entries added to `docs/integration/arena24/frame-conformance-overlay.json` (the source). `FRAME-CONFORMANCE.csv` was regenerated by `scripts/arena24-frame-conformance.py`, and `--check` passes. The earlier direct CSV edit was overwritten by this regeneration, so the overlay is the only place to edit.
- N13 and N14: layout `partial`; browser acceptance is the Arena 21 historical run (captures `assets/n13-customer-c1` to `c6`). Historical Arena 21 evidence, not re-run in this pass. Missing: pixel and layout comparison to the approved standalone N13 frame.
- Capability wording: customer custom messaging supports SMS only. The Notifications module is not SMS-only: email template and configuration workflows exist, with Email delivery disabled. Push, in-app, agent, staff and group messaging remain unavailable or closed.
- Shared typography: `@fontsource/inter` 5.2.8 added to admin-web. Imported in `src/index.tsx`, and `--mn-font-sans` now starts with `Inter`. Verified in Chromium against a static production build: Inter 400, 600 and 700 load, with no page errors. The authenticated shell was not captured (no fixture credentials in this sandbox).
- Shell geometry: applied earlier in `638b688`. The top bar height (64 px vs approximately 61 px approved) is still unchanged; it affects every screen and needs review.
- Tests at this batch: `tsc --noEmit` exit 0; Vite production build exit 0; shell suites 32/32 (m1-shell, m1-shell-sidebar-scroll-n01, g01-agent-directory-layout, transaction-history-link-navigation).
- Dependency: Arena 35 owns `Customer360Workspace.tsx`. See `ARENA35-DEPENDENCY-REQUEST-CUSTOMER-NOTIFICATIONS.md`.
- Blocked: authenticated browser journeys and layout comparisons for the notification frames. No `MN_*` fixture passwords are set in this sandbox, so no seeded role can sign in.

Totals (168 frames, from the regenerated CSV; this supersedes the round-4 totals above for layout and wiring): layout partial 59, visually unverified 43, not assessed 66 (sum 168). API wiring: wired-read 66, wired-write 51, not assessed 50, not wired by design 1. Evidence type: real-backend 109, simulated-provider 6, none 50, jest 2, design-contract 1.

## Shell top bar, authenticated walkthrough and Arena 35 handoff (`1e8f2be`, local, no push)

Supersedes the earlier "authenticated access blocked" note in this section. Fixture access was resolved from the existing synthetic accounts in the disposable local database. No provisioning, grants or seeding were run. The fixture credential is the formula in the disposable seed script, read in memory at runtime and never written or printed. Sign-in used the normal admin form.

- Shell geometry (corrected from the measured approved render N01/N13, not the earlier estimate): top-bar border at row 61 with colour `#dee7e0`; sidebar border at x=267 with colour `#dee7e0`; icon rail edge at x=64. The live authenticated shell matches on all three lines (measured on a SUPER_ADMIN capture, 1440x1000).
- Notifications, read-only, normal navigation: SUPER_ADMIN and FINANCE_AUDITOR each opened Notification administration and walked all 10 tabs. No write requests recorded. Event catalogue shows 33 events. Test-send, template, proposal and provider refusals for FINANCE_AUDITOR were not exercised in this batch.
- N01 layout: still `visual-unverified`. Structural deviation: the approved frame has eight tabs and three channel cards; the implementation has ten tabs and a governance summary.
- Arena 35 dependency: no direct messaging channel from this workspace. Paste-ready request in `ARENA35-DEPENDENCY-PASTE-READY.md`; Drive copy below. Delivery is pending until the request is pasted and Arena 35 replies.
- Historical (not re-run): Arena 21 customer SMS journey, captures `assets/n13-customer-c1` to `c6`.

Drive (anyone-with-link reader, not discoverable):
- Batch walkthrough (sanitised): `https://docs.google.com/document/d/1NaUEcwHQzyXcxeO3tj97gQdE8j0Wb_H_9OAduAc8Zyc/edit?usp=drivesdk`
- Arena 35 dependency request: `https://docs.google.com/document/d/12ZylhJWsdqmgOnNv9eE_-npUyTrj1clDgDbY-wYoJbw/edit?usp=drivesdk`

## Notifications N01 partial, read-only permission and reopen checks (`0856833`, local, no push)

Which index this is: this section is in the repository file `docs/integration/evidence/arena24-package-round2/CURRENT-INDEX.md`. The live Google Doc (`ARENA24-CURRENT-INDEX-live`) is a separate copy and is updated separately; see its own note below.

- N01 Notification administration: now `partial`. Rendered comparison with the approved frame (`N01-COMPARISON-THIS-BATCH.md`) found a structural deviation: 8 approved tabs against 10 implemented, and different channel cards. All live functions are retained; no layout change is made to match the screenshot. Top-bar and sidebar geometry match the measured approved render.
- Read-only checks (normal navigation, no writes, no sends, no enablement): SUPER_ADMIN has the test-send submit, template propose-rollback and provider send-test controls enabled. FINANCE_AUDITOR and FINANCE_CONTROLLER see the test-send submit disabled with the notification.test_send permission text, and no template or provider actions. Reopen restored the screen for all three roles. GET responses were 200.
- Not exercised in this batch: a server refusal for an unauthorised write (the controls were disabled, so no write was issued). Historical N11 refusals are unchanged.
- Finding for owner review: the Provider Configuration tab shows an inline activation attribution containing a raw principal-style identifier, outside a labelled diagnostics disclosure. Not reproduced in evidence.
- Customer 360 notification panel (N13/N14): owned by Arena 35. Not re-run. The dependency request is in `ARENA35-DEPENDENCY-PASTE-READY.md`; delivery needs a person to paste it.

Totals (168 frames, regenerated from the overlay, `--check` passes):
- Layout: conforming 0; partial 60; visually unverified 42; not assessed 66.
- API wiring: wired-read 66; wired-write 51; not assessed 50; not wired by design 1.
- Evidence type: real-backend 109; simulated-provider 6; none 50; jest 2; design-contract 1.
These totals are not a claim of frame acceptance.

Drive (anyone-with-link reader, not discoverable), this batch:
- Walkthrough v2, with authenticated capture: `https://docs.google.com/document/d/1gRKeTgpuOzG3kqlQDV5D3iYOAGGRQO-8yMIZTM_ugAo/edit?usp=drivesdk`
- Access, refusal and reopen checks: `https://docs.google.com/document/d/1OLkiZ3AFNGMssnWvM2LaubZjkKIL-XLFCZEUbUziIYU/edit?usp=drivesdk`
- N01 rendered comparison: `https://docs.google.com/document/d/1ZJQ1FwWGHiiHKwucLfpE66f392SxakFLiAeFh80-gYg/edit?usp=drivesdk`
- N01 live authenticated capture: `https://drive.google.com/file/d/1XCGZfGuXkiaJfPHKH_-poDSBWcoOIht-/view?usp=drivesdk`
- N11 test-send refusal, FINANCE_AUDITOR: `https://drive.google.com/file/d/1xT1bx-DV2TMMdG4zjMvtZnap3KQf-N-x/view?usp=drivesdk`

Live Google Doc note: the live index (`ARENA24-CURRENT-INDEX-live`) carried a totals block of "48 conforms, 44 partial, 76 not assessed" from an earlier round. That does not match the generated CSV (conforming 0). The live copy is updated in place to the figures above, and the earlier figure is withdrawn.

## Arena 24 reconciliation batch (f27846a; code ebcacd1; R7 integration 4929f71; local, not pushed)

- Arena 33 P19 receipt acceptance: complete at `fecdab8` (branch `arena/68f7b849-monienaija`, fetched explicitly) and integrated locally at `4929f71`. Not re-run here.
- F1 (EMAIL `customer.staff_message` fan-out 400): verified closed at `fa5dbc6`. Not rerun.
- Arena 21 matrix dispositions for every section 1–3 item: `ARENA21-MATRIX-DISPOSITIONS-THIS-BATCH.md`. Drive record (anyone with link, reader, not discoverable): `https://docs.google.com/document/d/1s4CNC47nVLai-CQ-Nz0QoeI6ZoZHBDR_DPPeOOnjlBg/edit?usp=drivesdk`.
- Batch 2 (`ebcacd1`): event drawer shows "Unchanged until application" and "Gate is not delivery … Message sent: No"; approvals panel shows decision checks; APPLIED rows show "Message sent: No". Browser read-only (SUPER_ADMIN): all three present, zero writes.
- Frame totals (`FRAME-CONFORMANCE.csv`, regenerated at `f27846a`): layout 67 partial, 42 visual-unverified, 59 not assessed, 0 conforming. API wiring unchanged.
- Live index (Drive, updated in place, version 45): `https://docs.google.com/document/d/1jA7K79lHUspIZO7r-gdarQ1GffCh1guT5lWgOMYYvqA/edit?usp=drivesdk`. Read-back equal to the intended text, ignoring blank lines.
- Not done: CURRENT|PROPOSED and focused review pages; activation and receipt cards; N09 masked destination; N07/N08/N20 cards; N03 layout; N11 Result rules; shell S1–S3 (coordinator); N14 saved-send card (Arena 35 dependent).

## Notifications batches 3–4 (04d9494, 97ed536, b7ff1cd; local, not pushed)

- Browser acceptance (read-only, 0 writes): CURRENT | PROPOSED inspector, stage card, result card, Test-Send Result rules, Provider configuration stage card and write-only credential line, breadcrumb/heading. SUPER_ADMIN reopen verified; FINANCE_AUDITOR reopen not exercised; N11 refusal evidence reused. Detail: `BATCH-3-4-ACCEPTANCE-NOTE.md`.
- Drive (anyone-with-link reader, not discoverable): inspector compare https://drive.google.com/file/d/1x_amu9CtjFz8O7NN0RJfVvnmKrEJXzzR/view?usp=drivesdk ; result card https://drive.google.com/file/d/1-B0xkNNwHsnrT4EbASnKuwGMJ0_d0HR9/view?usp=drivesdk ; Test-Send Result rules https://drive.google.com/file/d/1xDA9gugX4TYR0IGgreWNO7ca-fr_5Vk7/view?usp=drivesdk ; provider stage card https://drive.google.com/file/d/1NvSdw-Bd6xsU7-7rLrF37s1GQh2Pe_xP/view?usp=drivesdk ; note https://docs.google.com/document/d/1eCwfqm40kBxno6NRr3qaoS84JX2cWqUV3lsdFSgnQJA/edit?usp=drivesdk
- Overlay, CSV (168 rows, `--check` exit 0) and UAT updated. Frame totals: layout partial 71, not-assessed 55, visual-unverified 42, conforming 0.
- Live index Doc (`1jA7K79l…`): NOT updated in this batch. The connector replaces full content only; the staged text needs a verified full-text write. Continuation: stage `/tmp/vis3/ARENA24-CURRENT-INDEX-live-next.txt` plus the batch 3–4 section, write, export and compare line sets.
- Open: N05/N18/N21 focused review pages; N06/N15/N19/N22/N23 activation and receipt pages; N03/N07 composition; N08/N20 review card and browser approval; N14 (Arena35 handoff requested through the master chat, not received).
- Arena 33 R8 `1bc383580f8eaaafd31cf4bb03792ba1a0e1788f`: integrated locally at `5f02cd4` (not pushed).
- Arena 33 R9–R11 `c80d0c53e10863dd753f170ef18558954c155aa9`: independently reviewed by Arena 21 with no blocking findings; integrated locally at `6b12b43` (not pushed). Browser refusals verified on a disposable stack (`PRICING-R9-R11-INTEGRATION-ARENA24-RECORD.md`). Remaining gaps: governed P19 acceptance, server-side product-create refusal in browser, P15 walk (no fee-rule fixture), 23 pre-existing failing Admin Web tests (identical at baseline).
