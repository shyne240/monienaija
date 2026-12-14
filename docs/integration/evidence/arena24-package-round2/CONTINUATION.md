# CONTINUATION — Arena 2.4 (branch arena/2e7ff539-monienaija)

**Tip:** `8a5d519` (G03 + C04 proposal). Prior: `7e63ee9`, `a5a2bab` (publication + index), `329477b` (Finance code). Local commits only; nothing pushed, merged, deployed, activated or granted.

## Done this round
- Finance F03/F04/F05/F06/F11/F17/F19 implemented, jest/tsc green, live-verified on disposable stack 5185.
- Finance live captures and approved-vs-implemented montages published to Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH` (public reader, not discoverable); URLs in CURRENT-INDEX.md.
- Customers: 30 conforms / 1 partial (C04: standalone review route and server-persisted Reason field — UpdateProfileDto has no reason field; not faked).

## Not yet done (ordered)
1. Optional Drive uploads still local-only: r4-c03-personal-layout, r4-c08-manage-handoff, r4-c15-classes, r4-c05-address-evidence, r4-c07-activity, r4-c20-overview, r4-c21-suspended. Upload with make_public after each upload.
2. Agents module (27 frames). Current: G01 conforms; G02/G03 partial; G08/G09 conform; G10–G13, G21 partial; G04–G07, G14–G20, G22–G27 not assessed.
   Next: G03 (services & limits), then G04/G05/G06/G07 (onboarding — write paths need approval; drive only if backend allows), G14/G26/G27 (class configuration; Customer C15/C23 patterns).
3. Finance remaining partials: F07 (known-journal panel), F09/F10 (maker-vs-checker split; keep strings `Request Reversal Approval`, `Execute Approved Reversal`, `Audit Journal ID (UUID)`, `Audit Reason for Reversal`, `Approved Maker-Checker Request ID`, `Journal Entry Details`, `Reversal maker request created (request ID …)`), F08, F12–F15, F11 live drive (needs FINANCE_PREPARER + FINANCE_CONTROLLER pair).
4. Pricing (21), Administration (29) — read-only inspection first.

## Constraints to keep
- Never commit `google_drive/` or `pg-*.cjs`. Never run `/tmp/reset-db.cjs`. Persistent stack 5432/3000/5184 untouched.
- Disposable stack: DB 5433, API 3100, vite 5185 (live preview). Seeded Finance fixtures are in 5433 only.
- Drive: each upload needs its own make_public (reader, allow_file_discovery false). Retry once on failure; retain queue if blocked.
- Keep implementation, visual conformance, API wiring and real-backend acceptance separate in the crosswalk.

## Update at 8a5d519
- G03 Configured services added inside the Agent record (services table + 'Class assignment is separate' aside). Jest `agent-configured-services` 3/3; agent suites green; tsc clean. Still partial (single-page record, not tabbed; no live Agent in disposable DB).
- C04: `docs/integration/arena24/C04-REASON-CONTRACT-PROPOSAL.md` written. Reason contract OPEN (UpdateProfileDto has no reason field). Standalone review route not yet created.
- Tracker regenerated (168 rows, --check ok): layout 48/31/89, api 50 read/29 write/89 n-a, browser 75/93, evidence 75 real-backend / 4 jest / 89 none.

## Still open, in order
1. Agents: G04–G07 onboarding, G14/G26/G27 class configuration, G15–G20, G22–G25 (not assessed). Live Agent fixture needed in 5433 (create via onboarding API on disposable only).
2. Finance: F11 live maker/checker reversal (needs FINANCE_PREPARER + FINANCE_CONTROLLER on POSTED journal) — not yet driven; F07–F10, F12–F15 partial.
3. C04: route + Reason contract approval (dependency).
4. Pricing (21 frames) and Administration (29) — implement supported workflows after inspection.
5. Optional Drive uploads (7 staged captures) still local.

## Update at 500c6ca (this turn)
- G03: Services table + aside in the Agent record (8a5d519). Still partial: not a tab set; no live Agent fixture yet.
- C04: standalone review route NOT created. The review composition lives in the Personal information panel (CustomerPersonalInformationPanel.tsx, "Review profile change"). Route needs draft/review state lifted out of the panel. Reason contract still OPEN (docs/integration/arena24/C04-REASON-CONTRACT-PROPOSAL.md; not approved).
- F11 live (500c6ca): maker request 201 REQUESTED; self-approval 403 ROLE_MISSING (refused, but by role, not by maker≠checker); checker approval 201 APPROVED. Execution 404: journal a31e536e references a per-wallet account absent in disposable DB. Repoint was attempted and reverted (verified). Next: create a POSTED journal via a governed flow (agent funding execution) in 5433, then repeat steps.
- Disposable login: POST http://127.0.0.1:5185/api/v1/internal/a2/workforce/local-admin-sessions (the 3100 port alone 404s; the /api/v1 prefix is required). Passwords follow MonieNaija_<ROLE>_123!.
- Not started this turn: Pricing, Administration, G04–G07, G14/G26/G27, G15–G20, G22–G25.

## Checkpoint at 82ac73e
- Synthetic Agent `4461abe3-ae8c-401d-a70f-549e91a4fa5c` created via `scripts/local-dev-create-agent.js` (dev-only, real services). Temp password not recorded.
- Governed funding (AGENT_NETWORK_MANAGER maker → FINANCE_CONTROLLER checker/approver, Decision 7) produced posted journal `33dd5690-…` (500000 NGN). Verified in DB.
- F11 governed reversal done via API: request → role-refused self-approval (403 ROLE_MISSING) → independent approval → execution → compensating journal `7ffcfb6d-…` → reopen → idempotent replay. Evidence: F11-LIVE-GOVERNED-REVERSAL.md. Identity-level maker≠checker still NOT exercisable with seeded roles (documented).
- Login: POST http://127.0.0.1:5185/api/v1/internal/a2/workforce/local-admin-sessions. Roles: AGENT_NETWORK_MANAGER, FINANCE_PREPARER, FINANCE_CONTROLLER (`MonieNaija_<ROLE>_123!`, agent-network-manager uses same pattern).
- Agent funding routes: POST /internal/agents/{id}/fund-request; POST /internal/a2/workforce/approvals/{requestId}/approve; POST /internal/agents/funding-requests/{requestId}/execute.

## Remaining, in order (none started beyond this checkpoint)
1. C04 standalone review route: extract review state from CustomerPersonalInformationPanel into a route (hash `#customer-profile-review/<id>`) using existing PATCH /customers/:id/profile; Reason field stays absent/unavailable.
2. G03 tab navigation (Overview / Services & limits / Outlets & terminals / Activity / Funding / Access & support) in AgentNetworkScreen; live verify on synthetic Agent 4461abe3….
3. G04–G07 onboarding, G14/G26/G27 class configuration, G15–G20, G22–G25.
4. Pricing (21), Administration (29) per frame.
5. Publish F11-LIVE-GOVERNED-REVERSAL.md and refreshed index to Drive.

## Checkpoint at 0b1c1e6 (UI refactor turn)
Commits this turn: e1a789e (C04 standalone review route) · ae995f9 (G03 six-tab Agent record) · 0b1c1e6 (G03 live verification + tracker).
- C04: route `#customer-profile-review` inside CustomerPersonalInformationPanel. Draft held in panel state; Back to draft keeps it; Save profile uses existing PATCH /customers/:id/profile; a Reason line is shown as unavailable (no input). Jest: c04-review-route 4/4, customer-personal-information all green. NOT yet live-verified in the browser.
- G03: six tabs in AgentNetworkScreen; inactive panels stay mounted and are hidden by CSS class `agent-record-tab-panel--inactive` (NOT the hidden attribute: role queries in 47 existing tests would otherwise break). Existing tests were not rewritten to click tabs; migrating them to tab-aware queries is a follow-up. Live (5185, AGENT_NETWORK_MANAGER, synthetic Agent local-dev-ca46a3c2) verified: one panel per tab; Services shows real class capability.
- F11: API chain complete (see F11-LIVE-GOVERNED-REVERSAL.md); browser acceptance still OPEN.
- Drive published this turn: r5-g03-services-live https://drive.google.com/file/d/1xP-QzCtsMM21JWqjmLKu_L4TS3ZDfZ3g/view and r5-g03-overview-live https://drive.google.com/file/d/1XmfAXX62c9KDXgaYGVuSIqUTgccnpPIY/view (folder 1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH).
- Browser note: /tmp/chromium needs LD_LIBRARY_PATH=/tmp/al2023/lib (libnspr4); the live script is /tmp/g03-live.cjs.

## Still open, in order
1. C04 live check on 5185 (Edit → Review changes → Back → Save → reopened record).
2. Agent onboarding (G04–G07) and class configuration (G14/G26/G27) as connected workflows.
3. Remaining G15–G20, G22–G25.
4. Pricing (21 frames) and Administration (29 frames): inspect contracts, implement supported layouts.
5. Migrate the 47 tab-hidden Agent tests to tab-aware queries.
6. Publish updated index (Drive) with complete URLs.

## Checkpoint at this turn (C04 live, G03 404 root cause)
- C04 live check done (5185, SUPER_ADMIN, Zainab Ibrahim): review route, Back to draft, Save, read-back of middleName 'C04Live'. No reason field in the profile payload. Overlay updated. C04 stays partial on the Reason contract only.
- G03 expected 404 root cause: institution-scope denial on /internal/agents/{id}/class/* for the synthetic Agent (no affiliation; manager is institution-assigned). Fail-closed; not loosened. Open decision + agent-specific copy fix.
- Git history note: the branch carries commits 82ac73e (F11 governed live reversal, journal 33dd5690), ae995f9 (G03 six tabs), 0b1c1e6, 2fc925e. The earlier note that F11 execution was blocked is superseded by 82ac73e.
- Agent suites: `npx jest __tests__/agent-` 142/142 pass in this turn.
- Published index still 00d451b; a refresh is needed to include 82ac73e–this commit.
- Still open, in order: G04–G07 onboarding; G14/G26/G27 class configuration; G15–G20, G22–G25; Pricing (21); Administration (29) incl. notification management; C04 Reason contract decision; agent-scope decision; identity-level maker≠checker (not exercisable with seeded roles).

## Checkpoint af1ab86 (setup gaps resolved)
- G03: governed institution approval (evidence → lifecycle request → FINANCE_CONTROLLER approve/execute) and Agent affiliation (ASSIGN request → approve → execute) on disposable stack; OPERATIONS scope granted by SUPER_ADMIN as fixture setup. Class endpoints 200 for scoped manager; out-of-scope and absent both "Record not found" (4 endpoints each). Tab keyboard: Arrow/Home/End; inactive panels 0 reachable (live). Jest 5/5. API rebuilt from dist and restarted with launcher env from /tmp/api.env.
- Maker/checker: identity rule verified at service boundary (test/privileged-action-approval.service.spec.ts 3/3, includes same-principal dual-role case). Live dual-role principal not created (no supported legitimate assignment; registry keeps roles disjoint). See MAKER-CHECKER-BOUNDARY.md.
- C04: Reason unavailable, standalone route verified live earlier. Dependency open.
- Index: CURRENT-INDEX rewritten to af1ab86; Drive ARENA24-CURRENT-INDEX-af1ab86 (1uCCgSZdy-t27XlkXVY8jFtQomd-Zq06b). 00d451b superseded.
- NOT DONE this turn: G04–G07, G14/G26/G27, G15–G20, G22–G25, Pricing (P06–P07, P12–P14, P16–P21), Administration (N02–N25 incl. notification management: customers/agents/staff messaging, templates, automatic events, scoped recipients, preview/confirm, delivery history). Staff push, groups/bulk, provider activation remain unavailable/open.

## Checkpoint: 87b8902 (G05 submit, G06/G07 API chain)
- Committed: 1063f13 (G05 two-column, submit label, captures r7-g05-*); 88ff459 (G05 layout set back to partial); 87b8902 (G06/G07 chain evidence).
- G05: live refusals, draft save/reopen, single submit verified. Layout still partial until an approved-vs-implemented comparison is produced.
- G06: API review chain verified (self-approval 403, SUPER_ADMIN review and approve 200). G06 review-detail UI not built.
- G07: activation verified at API level (ACTIVE Agent linked to origin application). Activation UI not built; unapproved refusal not tested.
- Open: support-ticket Jest run; /tmp/g03-live.cjs UI scoped check; CHECKPOINT, RECONCILIATION, APPROVED-PACKAGE-INVENTORY refresh; CURRENT-INDEX rewrite to 87b8902 and Drive upload of the new index and evidence (not yet done this turn).

## Checkpoint: 1ebf073 (G06 review detail and G07 activation, browser-accepted)
- Code: AgentNetworkScreen.tsx (review detail with decision, Approval-is-not-activation callout, activation review, result, Open Agent record; linked status taken from queue projection); agent-network-redesign.css (.agent-review-*).
- Browser acceptance: G06-G07-WALKTHROUGH.md (7 steps) and r8-g06-*.png. API refusals and repeat activation: G06-API-REFUSALS.sh.txt.
- Affected tests: 66/66 (8 suites) on final code.
- Open: G05 approved-vs-implemented comparison; G06 and G07 frame-vs-implementation visual comparisons; CHECKPOINT, RECONCILIATION, APPROVED-PACKAGE-INVENTORY, CURRENT-INDEX rewrite to 1ebf073 and Drive upload of the walkthrough and index; support-ticket Jest; /tmp/g03-live.cjs scoped check; remaining Agent workflows; Pricing and Administration including notification management (customers, agents, staff) — not started.
