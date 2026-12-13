# MonieNaija Admin Web — usability audit and proposed designs

**Arena 24 · audit revision `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`** (branch `arena/5-main-web-integration`)
**Every design in this pack is `PROPOSED DESIGN — NOT IMPLEMENTED`.** No product code, permission, configuration or data was changed; nothing was pushed, merged or deployed.

---

## 0. How to read this document

Every statement carries one of three labels, because the three have very different standing:

| Label | Meaning |
|---|---|
| **[browser]** | Seen in a running copy of the app in this workspace (`apps/admin-web` dev server, and the checked-in acceptance screenshots under `docs/admin-*/evidence/`). |
| **[source]** | Read directly out of the repository at the revision above, and **not** observed running: route policy, function grants, component logic. |
| **[assumption]** | My inference or my proposed design choice. Not a fact about the product. |

Where the product and the brief disagree I say so; I do not paper over it, and I do not invent a
permission, endpoint, fee or policy to make a screen work.

**Coverage limits, stated up front** (full detail in §9):

- No headless browser was available in this environment (Playwright download blocked; no Chromium,
  no Postgres, no Docker). I could not drive the real admin app end-to-end against a live API, so
  **no journey in this audit was completed inside the product**. Browser evidence is therefore
  (a) the dev server rendering the shell and screens in this workspace, and (b) the project's own
  acceptance screenshots.
- Funding, approvals and support-session behaviour is reported **[source]** only.
- MUSE's proposal was **not** opened, read or copied. This pack is an independent direction.

---

## 1. What exists today

**Stack [source]**: React 18 + Vite 5 + Zustand + `react-select`; Jest tests including an
eleven-role menu-visibility suite. 40 CSS files under `screens/authenticated` and 7 under
`components`, plus 362 inline `style={{…}}` attributes — i.e. there is a token layer
(`design-system/tokens.css`) but it is not the only source of visual truth.

**Shell [browser + source]**: a 280px sidebar (72px icon rail + panel), a 64px top bar, `#f5f8f6`
canvas, radii 4/8/12/16/pill, type from 11–32px, no dark mode. The shell is coherent and the rail
is a real navigation idea; the problems below are about *what is inside* it, not the frame.

**Navigation inventory [source]**: `Layout.tsx` declares **8 sections / 35 items**; the
`AdminView` union has ~48 members; `canAccessAdminView()` is the single function-code gate. Three
views (`cashToCashOps`, `cashIn`, `cashOut`) are granted to three roles but
`CashToCashOperationsScreen` is **never imported** by `Layout` — a menu entry can be reachable by
policy and still dead in the UI.

Reachability, computed by *executing* `canAccessAdminView` for each of the 11 catalogue roles
(38 views × 11 roles, `/tmp/matrix.json`):

| Role | Views reachable | Notable gaps |
|---|---|---|
| SUPER_ADMIN | 32 / 38 | — |
| FINANCE_AUDITOR | 27 | no approvals inbox |
| FINANCE_CONTROLLER | 15 | no customer record at all |
| OPERATIONS | 13 | no approvals inbox |
| **FINANCE_PREPARER** | **10** | **no `agents`, no `approvalsInbox`, no `transfers`** |
| ADMINISTRATOR | 10 | — |
| AGENT_NETWORK_MANAGER | 6 | **no approvals inbox** |
| COMPLIANCE | 6 | reads the customer record but has **no support workspace** |
| CUSTOMER_SERVICE | 4 | dashboard, customers, customerClasses, support |
| TREASURY | 3 | — |
| RISK_FRAUD | 2 | — |

This table is the single most useful artefact in the audit: it shows that **the menu is role-aware
already, but the role model does not match the work model.** Scenario B is the sharp example.

---

## 2. The eleven roles: task → workspace

Derived from the seed catalogue (`authorization-catalogue.seed.ts`) function grants plus the views
`canAccessAdminView` actually opens. Grant counts: SUPER_ADMIN 80, FINANCE_CONTROLLER 35,
OPERATIONS 31, FINANCE_AUDITOR 26, FINANCE_PREPARER 23, COMPLIANCE 19, AGENT_NETWORK_MANAGER 16,
ADMINISTRATOR 12, CUSTOMER_SERVICE 7, RISK_FRAUD 1, TREASURY 1.

| Role | Main task in the source | Permitted workspaces today |
|---|---|---|
| CUSTOMER_SERVICE | Serve a customer: read record, wallets, transactions; log/answer tickets; move service class | dashboard, customers, customerClasses, support |
| OPERATIONS | Run customer lifecycle, PII, workforce create/suspend, cash operations | 13 views incl. customers, kycQueue(no), transfers, cash-in/out, workforceAccess |
| COMPLIANCE | KYC decisions and compliance cases | dashboard, customers, kycQueue, complianceCases, customerClasses, institutions |
| RISK_FRAUD | Fraud case execution (1 grant) | dashboard, fraudCases |
| AGENT_NETWORK_MANAGER | Recruit/manage Agents; **initiate** Agent funding | dashboard, agents, agentClasses, institutions, limitCatalogue, limitAssignments |
| FINANCE_PREPARER | Prepare financial proposals; never approve | dashboard, institutions, ledgerExplorer, platformFunds, fee/commission/reward rules, productCatalogue, limitCatalogue, limitAssignments |
| FINANCE_CONTROLLER | Independently approve governed actions, then execute | 15 incl. approvalsInbox, agents, ledgerExplorer, platformFunds, pricing, roleGovernance |
| FINANCE_AUDITOR | Read-only audit and inspection | 27 incl. auditEvents, auditInspection — **no approvals inbox** |
| TREASURY | Reconciliation and banking operations | reconciliation, bankingOperations, dashboard |
| ADMINISTRATOR | Workforce administration, super-admin recovery | workforceDirectory, workforceAccess, roleGovernance, agentClasses, customers, dashboard, dashboardSettings, superAdminRecovery |
| SUPER_ADMIN | Everything | 32 |

**SUPPORT is inspected separately because it is not a catalogue role [source].** It is a principal
type provisioned by OPERATIONS/SUPER_ADMIN with scopes `support:ticket:read|reply|status` plus
`customer.manage_support_case`; its `customerAccess` is explicitly `NONE`, assurance level
`PASSWORD`, session TTL 900 s, and it is **exempt from `audit.view`** (documented) and absent from
operational route policies. It is excluded from `agent.view` routes, whose allowed principal types
are `OPERATOR/SERVICE/PRIVILEGED`. It also has **no admin-web call site** for
`POST /internal/support/workforce-sessions` — the screen that would use a support session does not
exist in this client. Design consequence: a support operator gets a ticket workspace, and *not* a
customer record (§5, D5).

---

## 3. Prioritised usability problems

P1 = blocks the task. P2 = costs time or invites error. P3 = polish with a real cost.

### P1 · Scenario B cannot be performed by the role the brief names

**(S1) The funding maker function is not held by Finance Preparer. [source]**
`governed-action.registry.ts` defines `AGENT_FUNDING_ACTIONS.FUND`: initiating roles
`[AGENT_NETWORK_MANAGER]`, approving roles `[FINANCE_CONTROLLER]`, MFA, self-approval prohibited,
one approval. The seeded grants give FINANCE_PREPARER **no `agent.*` function at all**. Add the nav
matrix: FINANCE_PREPARER cannot reach `agents` or `approvalsInbox`. So a "Finance Preparer prepares
a funding request" step has **no route in this revision** — not a hidden one, none.

**Proposed design response**: design the maker flow for the role that can actually do it
(Agent Network Manager), and add an explicit, honest denied screen for Finance Preparer (B5) that
names the owner and the decision the product owner must make. Do not invent a grant. Do not render a
disabled form: a disabled form says "temporarily unavailable", which is false.

**(S2) Approval and execution are one concept in the UI and two actions in the API. [source]**
The chain is `POST /internal/agents/:id/fund-request` → `GET /internal/agents/funding-requests` →
`POST /internal/a2/workforce/approvals/:id/approve` → `POST /internal/agents/funding-requests/:id/execute`,
with `executeApprovedRequest` re-verifying hash, fingerprint and approval binding, and requiring the
executing Controller to be the approving one. Approval TTL is 900 s by default, bounded 60–86 400 s.
The existing approvals screen presents a single "approve/handoff" notion and a handoff token. An
operator can reasonably believe approving has paid the Agent. It has not.
**Response**: C1 states on the row that approval does not move money; C2 draws two stages
(1 Approve · Active now / 2 Execute · Unlocks after step 1); C3 shows step 1 done, step 2 pending,
and "who acts next".

**(S3) Agent funding is addressed by raw identifier. [source]**
`POST /internal/agents/:agentId/fund-request` takes an id; the checked-in approvals evidence
(`docs/admin-one/evidence/approvals-batch/detail-1440.png` [browser]) shows raw UUID columns. An
operator choosing an Agent by UUID is a data-entry hazard with a money consequence.
**Response**: B1 selects the *business* (name, reference, verified phone) and keeps the identifier
behind the screen.

**(S4) Eligibility is checked after submission, not before. [source]**
The funding service refuses unknown/deleted Agents, non-`ACTIVE` Agents, Agents without the
`AGENT_FUNDING` capability, inactive or wrong-currency funding pools, and any institution-attributed
wallet ("must be funded from the institution funds authority"). All of those are knowable before an
amount is typed.
**Response**: B1 surfaces the six checks and explains the ineligible row instead of offering it.

### P1 · The customer directory contract does not match the backend

**(S5) The search the UI offers cannot succeed against the real API. [source]**
`CustomerDirectoryScreen` validates a *paged* envelope (`validDirectory`, lines 67–87) and sends
`search`, `kycLevel` and `kycStatus` (`queryString`, 209–219). The backend's `CustomerQueryDto`
whitelists only `status`, `type`, `page`, `limit`, and `main.ts` runs
`ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` — so `search` is a **400**, and
`CustomerService.list()` returns a **bare array** with no total and no KYC aggregation. The only
thing that returns the shape the UI expects is the synthetic preview server
(`docs/admin-m2/preview/server.cjs:43`). This is the highest-value finding in the audit: the demo
path and the product path diverged.
**Response**: A1 is designed against the *service the role needs* — name, reference, authorised
contact — and the audit recommends the API change rather than a UI workaround (§7).

**(S6) Two directories have no heading at all. [source]** `CustomerDirectoryScreen` and
`WorkforceAdminScreen` render no `h1`; the page begins with filters. Screen-reader users get no
orientation and sighted users get no statement of purpose. **Response**: every proposed frame opens
with a title, a one-line subtitle and a breadcrumb.

### P2 · Guidance is prose where it should be structure

**(S7) Permission explanations are long prose blocks. [source]** `CONFIGURATION_REVIEW_REMEDY`,
`blockNextAction` and the operating-decision copy in `Customer360Workspace` (1342–1365) emit
paragraphs of permission-specific text in a `cm-policy-notice` styled lock. The content is right;
the form is wrong — an operator scanning for "can I do this?" has to read.
**Response**: the five-cell access strip answers "can they transact right now?" in one line, and
"Permitted next actions" lists what *this* role can do with the owner named for what it cannot.

**(S8) Transaction access has three states but no visible vocabulary. [source]**
`transactionAccess` returns `ALLOWED / UNDETERMINED / BLOCKED` (`CustomerRegistrationReviewPanel`,
347). The middle state is the dangerous one — an operator cannot tell "nothing is blocking" from
"we could not tell". **Response**: A2 says "No restriction is blocking this customer" *and* states
that a failed transfer was refused by the per-transaction check, which this view does not evaluate.

**(S9) 52 native `confirm()` prompts. [source]** `AgentNetworkScreen` 15, `AgentFundingPanel` 8,
`NotificationManagementScreen` 5, `InstitutionRelationshipTabs` 4, plus five other screens.
A browser confirm cannot show the amount, the Agent, the approval state or the consequence.
**Response**: destructive and money actions carry the facts in the frame (C2/C3, the
`Execution is irreversible` notice) instead of a modal interrogative.

### P2 · Screen-level

**(S10) Customer 360 has three tabs [source, `CUSTOMER_STATUSES`/tab config] yet the role can read
wallets, transactions, tickets, class, address and contact methods.** Six granular reads, three tab
slots, and the operating decision is buried in prose. **Response**: A2's tab strip names the
sections in the operator's own words (Overview, Wallets & activity, Support tickets, Personal &
contact, Proof of address, Lifecycle & audit) and each tab is a permission the role actually holds.

**(S11) Masking is inconsistent in form. [source]** `mn-••••1234` and `•••• A1B2` coexist;
masking is applied per-field in several components rather than once at the boundary.
**Response**: one convention (`prefix-••••last4`), applied in one place, and every screen states
what is masked and why (A2 identity card).

**(S12) Numbers.** Amounts appear with inconsistent grouping/decimals across funding, ledger and
customer views, and a ₦ glyph can render as tofu when the font stack falls back. **Response**: one
`money()` primitive (Inter for figures, a Naira-capable face for the glyph, kobo always shown).

### P3

**(S13)** Icons drawn from text glyphs (⌕, ⌄, ◧) render as tofu in some environments. **[source]**
**(S14)** Toast-style feedback for saves whose reference the operator then needs to quote. **[source]**
**(S15)** Empty states that say "No results" without naming the search coverage. **[browser]**

---

## 4. Proposed navigation (role-aware, not permission-shaped)

The existing rail is a good idea with a bad payload: it groups by entity ("Agents", "Money"), so a
Controller's approvals — the thing they do all day — sit inside Platform while a Preparer's pricing
work sits under Pricing. The proposal groups by **the job being done**:

```
Work      Dashboard · My queue
Customers Search · Customer 360 · Classes · Support
Agents    Directory · Classes & limits · Funding
Money     Transactions · Cash-in/out · Cash-to-cash
Finance   Ledger · Reconciliation · Platform funds · Banking
Pricing   Fees · Commission · Rewards · Products · Limits
Risk      KYC queue · Compliance · Fraud
Platform  Workforce · Roles · Approvals · Health · Audit · Notifications
```

Rules the proposal enforces:

1. **Every entry maps to an existing `AdminView`.** No destination is invented; the regrouping is a
   label and ordering change only.
2. **An entry the principal cannot open is not rendered** (as today) — but nothing that *is*
   rendered is dead. `cashToCashOps`/`cashIn`/`cashOut` must either gain a screen or lose the entry.
3. **The approvals inbox is promoted out of "Platform".** It is a daily queue for the Controller,
   not an admin setting (§3 S1/S2).
4. **Scenario-specific nav is shown in the frames**: the Agent Network Manager sees
   `Agent funding` + `My submitted requests`; the Controller sees `Approvals inbox` + `Decided by me`;
   Customer Service sees four items and no money surface at all. This is the *same* component with a
   different item set, drawn from the grants that already exist.

---

## 5. What was designed

Thirteen frames, all `PROPOSED DESIGN — NOT IMPLEMENTED`, all 1440×1000 except the 390px
adaptation and the two reference sheets.

| # | Frame | Purpose |
|---|---|---|
| A1 | Customer search | One box for name / reference / authorised contact; status before depth; role card |
| A2 | Customer 360 | Who · can they transact · what happened · what may I do (owner named for the rest) |
| M1 | Customer 360 at 390px | Same four answers, same order; sheet nav; hand-offs kept as owners |
| B1 | Find the Agent | Search the business, not the id; eligibility before the amount |
| B2 | Prepare the request | ₦50,000.00 in, 5,000,000 minor units out; what the approver will see; no fee guessing |
| B3 | Review | The exact instruction; maker cannot approve; four-step explanation |
| B4 | Submitted | Nothing moved; status ladder; explicit TTL countdown; maker's own list |
| B5 | Denied (Finance Preparer) | The honest state behind the brief's role mismatch |
| C1 | Approvals inbox | One queue; Agent, maker, remaining window; "approval does not move money" |
| C2 | Request detail | Instruction + platform verification + two staged steps |
| C3 | Approved → execute | Step 1 done, step 2 irreversible; who acts next |
| S1 | Design system | Palette, type, spacing, radius, state rules |
| S2 | State library | Loading, empty, denied, validation, saved, expired |

### The design decisions worth arguing about

1. **One question per band.** A2 answers "can they transact right now?" before it shows a balance.
   If the answer were "no", the band would say no and name the block — a customer-service operator's
   first question is never "what is the balance".
2. **Money amounts are never mid-sentence.** `₦` comes from a different font; embedding it in a
   paragraph loses the space after it. Amounts are separate spans, and the ₦ is optically tightened.
3. **Approval ≠ execution is drawn, not written.** C1 (row note), C2 (two stages), C3 (state
   timeline) each say it a different way, because the failure mode is an operator believing a
   approval paid someone.
4. **Denied states name the owner.** B5 and the "Not available to your role" block on A2 never show
   a disabled control; they show who holds the function.
5. **No invented policy.** B2 explicitly refuses to estimate fees or commission ("Computed by the
   posting"); nothing in the pack quotes a fee, a limit or a policy that is not in the source.

---

## 6. States

Six, drawn for the flows rather than described: **loading** (skeleton keeps final column widths),
**empty** (names search coverage and three concrete next tries), **denied** (names the owner),
**validation** (error under the field it belongs to, naming the fix — including the kobo-as-naira
trap the minor-units API invites), **saved** (carries the reference and states what did *not*
happen), **expired** (approval TTL lapsed; says nothing posted and what to do).

---

## 7. Backend dependencies and implementation implications

Nothing here is a request to change permissions. These are the dependencies the *designs* assume,
and the owner decisions they expose.

| # | Dependency | Why the design needs it | Owner decision |
|---|---|---|---|
| 1 | Customer search endpoint accepting `search` (name/ref/contact), returning `{items,total}` | A1's single box and match count | **Product + API.** Today `search` is a 400 under `forbidNonWhitelisted` |
| 2 | Customer list including status, KYC level, opened date | A1 removes filters that cannot be honoured | API |
| 3 | Agent search by business name/reference/phone + eligibility projection | B1 selects a business, not a UUID | **API (new read)**. Cannot be built in the client from `agent.view` alone |
| 4 | Eligible/ineligible reason per Agent (attribution, capability, pool state, open request) | B1's six checks | API; the rules exist in `agent-funding.service.ts` but are not exposed as a read |
| 5 | Fee/commission preview for a funding request | B2 deliberately does **not** estimate | Product: either expose a preview or keep "computed by the posting" |
| 6 | Approval + execution as distinct UI states, with TTL surfaced on the row | C1/C2/C3 | API: the approval record must expose `expiresAt` and the execute link |
| 7 | Funding request **cancel** | B4 says there is no cancel route; an expired window is the only exit | Product. Today it is honest but harsh |
| 8 | Support session for a customer context | D5 (denied screen) is the honest alternative | Product: should Support read a customer record at all? Today `customerAccess: NONE` |
| 9 | A maker function for Finance Preparer — or not | B5 | **Product (Decision 7).** Do not "fix" by granting quietly |
| 10 | Screen for `cashToCashOps`/`cashIn`/`cashOut` or removal of the entries | nav rule 2 | Product |

Effort shape **[assumption]**: the navigation regroup and per-role item sets are a `Layout.tsx`
change plus labels (~1–2 days). A1 and A2 are largely presentational but blocked on dependency 1–2.
B and C are **blocked on dependency 3–6**; the screens can be built against a preview fixture, but
shipping them before the reads exist would repeat exactly the divergence found in S5.

---

## 8. Assumptions

1. **[assumption]** The 11-role catalogue is the authoritative role set, and `SUPPORT` is a
   principal type outside it (evidence: absent from `authorization-catalogue.seed.ts`, present as a
   principal type with its own scopes).
2. **[assumption]** The brief's "Finance Preparer prepares a ₦50,000.00 Agent funding request" is a
   product intent that has not landed in grants, not a description of current behaviour.
3. **[assumption]** Agent funding is shown for a **platform-attributed** Agent because
   institution-attributed wallets are refused server-side; the illustrative Agent (Bola Adeyemi) is
   therefore unattributed.
4. **[assumption]** Amounts are NGN with two decimals; the API's minor unit is the kobo.
5. **[assumption]** Illustrative names, references, balances and timestamps are invented for
   illustration and are not customer data. No production data was accessed.
6. **[assumption]** The brand limitation: only the supplied logo and its sampled palette were used.
   No MonieNaija font, icon set or illustration file was supplied, so the type and icon treatment in
   this pack is a proposal, not a recovered original.

---

## 9. Deliverables, sanitation and what is deliberately excluded

| Deliverable | Where |
|---|---|
| This audit | `AUDIT.md` |
| Thirteen frame PNGs (full size) | `out/*.png` |
| Clickable single-file prototype (offline; images inlined) | `out/arena24-prototype.html` |
| Walkthrough PDF of the three scenarios | `out/arena24-walkthrough.pdf` |
| HTML report | `out/arena24-report.html` |
| Design sources (`ds.js`, `shell.js`, screens, build) | `src/`, `build.js`, `build-prototype.js` |

Published to Google Drive: **sanitised screenshots and documents only**. Excluded by policy and by
construction: product source, scripts, patches, credentials, builds, `node_modules`, dev-server logs.

### Coverage limitations (repeat, because they bound every claim)

- **No end-to-end browser run** of the admin app: no Chromium, no Playwright download, no Postgres,
  no Docker in this environment. No permission was exercised against a live API.
- **Funding/approval behaviour is source-read only.** The dev-only
  `POST /internal/a2/workforce/local-admin-sessions` route (gated on `NODE_ENV` +
  `A2_WORKFORCE_ENABLED`) was *not* called, and the live API was not called.
- **SUPPORT has no admin-web client call site** in this revision, so its screens are described from
  the server contract, not observed.
- **MUSE's proposal was not inspected.** Any similarity or difference is unassessed by design.

---

## 10. Checkpoint

- **Reviewed revision**: `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` on
  `arena/5-main-web-integration`; working tree clean; nothing modified in product code.
- **Coverage**: 11 catalogue roles + SUPPORT; 35 rendered menu items vs 38 policy-reachable views +
  ~48 `AdminView` members; three scenarios designed; 13 frames exported and visually inspected.
- **Deliverables**: listed in §9; every image and PDF was opened and inspected before delivery.
- **Running processes**: a Vite dev server for `apps/admin-web` was started during the audit for
  browser-rendering evidence and is **not** part of the deliverable; the design frames need no server.
- **Next action**: owner plus coordinating chat compare this direction with MUSE's independent
  proposal, then choose one. **Do not start implementation from this pack** — three of the four
  scenario-B/C dependencies are API reads that do not exist yet (§7).
