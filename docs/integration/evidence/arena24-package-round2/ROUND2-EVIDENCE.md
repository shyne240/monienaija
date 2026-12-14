# ARENA 24 — corrected package, round 2 evidence

Sanitized. Source, builds and unsanitized captures stay in the workspace and are never uploaded.

**Tested revision:** local HEAD `f5ac28e` (plus the commits named per slice). Nothing pushed,
merged, deployed or activated. Branch `arena/2e7ff539-monienaija`, status `active`.

**Package verified:** 168 frames retrieved and parsed (see `APPROVED-PACKAGE-INVENTORY.md` §1).
Retrieval succeeded for every artifact; no file or request failed.

---

## What this round corrected

The previous round concluded the package contained 13 frames and therefore that pricing, commissions,
rewards, limits, finance, ledger, reconciliation, compliance/KYC, support, notifications and
administration had no designs. That was wrong — it was scoped against the superseded comparison
checkpoint. Dependency #1 is withdrawn; the modules are designed and are being implemented.

---

## Slices completed in this round

| Commit | Frames | What changed |
|---|---|---|
| `9b44ba8` | — | Scope corrected to the 168-frame package; both CSVs committed as the derivation source |
| `5875fa7` | F15, F16 | Banking navigation investigated: function-gated, not omitted. Fixed fixtures and a real crash |
| `fc71721` | — | Navigation follows configured functions, not role labels |
| `c7de4c5` | P01 P02 P08 P09 P10 P11 | Commercial chrome: crumbs, per-destination title/lede, two-column workspace, workflow aside |
| `86d8f4b` | P05 | CURRENT/PROPOSED comparison table with naira/percentage/WAT formatting |
| `fbdcba7` | P04 | Four-stage workflow strip inside the authoring drawer |
| `fb4f502` | F07 | Ledger chrome and the frame's "no general journal list" boundary |
| `f5ac28e` | S01 | Support inbox framing and an honest queue-control disclosure |
| `36b7033` | N01 | Notification administration framing, configuration-stage boundary; fixed a flex-header defect that pushed the `<h1>` to the far right |
| `081d552` | C01 | Customer directory framing; `PageHeader.breadcrumb` added so all destinations share one crumb implementation |
| `4608fae` | I01 | Institution directory framing; scope claim measured against the running API |
| `3726bf1` | F01 F02 | Trace-screen framing and "No global listing promised"; corrected a mis-scoped rename |
| `a2ba31c` | K01 | KYC assessment review; "assessment state is not account lifecycle" |
| `e973018` | G01 | Agent network; found and fixed a screen with no `<h1>` at all |
| `ee9db87` | — | Breadcrumbs on 18 more destinations; full jest suite made green (1584 passing) |
| `2dc8c9d` | P05 | Diff wired into the authoring drawer's review step; fixed a UTC/WAT label contradiction |
| `2d95153` | — | Crumb + level-one heading coverage verified across all 32 destinations |

---

## 1. Banking investigation — the requested separate enquiry

**Finding: the banking destinations were never omitted. They are gated on different functions.**

Authority read from `src/authorization-catalogue/authorization-catalogue.seed.ts` (11 roles), then
confirmed against live seeded sessions — catalogue and runtime agree exactly.

| Role | `bankingOperations` (needs `reconciliation.view`) | `bankingCredentials` (needs `banking.provider.view`) |
|---|---|---|
| SUPER_ADMIN | yes | yes |
| FINANCE_AUDITOR | **yes** | no |
| TREASURY | **yes** | no |
| FINANCE_CONTROLLER | no | **yes** |
| FINANCE_PREPARER | no | **yes** |

Not an omission — two populations with different functions. The earlier "documented coverage gap"
was itself the defect: the representative fixtures carried no banking scopes at all, so the test
catalogue never exercised either destination. A fixture gap was being reported as product policy.

**A real crash surfaced as soon as the coverage existed.** `BankingCredentialSettings` dereferenced
`status.adapter` unconditionally; a partial payload threw and took the whole screen down, losing the
profile status too. `adapter` is typed as required, but a type describes a complete response, not a
guarantee that every response is. Now read defensively — missing evidence reports "Not reported" /
"UNRESOLVED". This class of defect can only appear once a destination is actually rendered under a
role that can reach it.

Live, four roles, zero console errors:

```
FINANCE_CONTROLLER  operations=false credentials=true   credentials screen RENDERED
FINANCE_AUDITOR     operations=true  credentials=false
TREASURY            operations=true  credentials=false
FINANCE_PREPARER    operations=false credentials=true   credentials screen RENDERED
```

## 2. Function assignments preserved, not frozen into role exclusions

Audited every `roles.includes(...)` in the navigation guard and separated two different things.

**Decoupled** (the role label was a frontend invention):
- `agents` — a holder of `agent.fund`/`agent.defund` was additionally required to be one of two
  hard-coded roles. Functions are assignable and revocable, so this turned a configurable grant into
  a permanent exclusion.
- `roleGovernance` operational pair — gated on ADMINISTRATOR/SUPER_ADMIN, but that route has no
  `initiatingRoles` entry; it checks the function plus principal type (OPERATOR/PRIVILEGED).

**Retained, because the server genuinely enforces it:**
- `roleGovernance` finance pair — `workforce.role.assign`/`.revoke` are constrained by the legacy
  maker/checker rule whose `initiatingRoles` for FINANCE_ROLE_ASSIGN is `["SUPER_ADMIN"]`. An
  ADMINISTRATOR holding the function really would be refused.
- `approvalsInbox` — the approval service itself checks `privileged:approve` plus FINANCE_CONTROLLER.
  Removing the role test would surface a queue the server refuses to act on.

Live visibility unchanged for all five roles (Super Admin, Controller, Agent Network Manager,
Customer Service, Preparer) with zero console errors.

## 3. Commercial configuration — P01/P02/P04/P05/P08–P11

Adopted the frames' structure without discarding working functions: six-tab registry, governed
filters, pagination, per-page search disclosure, detail drawer, authoring drawer, reward proposal
panel, both apply/refresh paths and all endpoint contracts are untouched.

The frames' substantive changes:
- **Per-destination title and lede.** One generic "Commercial Rule Registries" heading served six
  surfaces. Products now reads "Read the catalogue and identify missing dependencies before changing
  a rule" — a sentence that says what the surface is *for*.
- **Two-column workspace** with "Configuration workflow" on the right, where an operator looks for
  the consequence of a button, instead of a full-width banner.
- **"No policy invented"** callout stating amounts come from the record and unconfigured is not zero.

Unit behaviour pinned (37 cases across two files), including the pack's own worked examples as
literal assertions:

```
2,500 kobo               → ₦25.00        (never ₦2,500.00 or ₦0.25)
50 basis points          → 0.50%         (never "50%")
unconfigured amount      → "Not configured"   (never ₦0.00)
configured zero          → ₦0.00         (zero is a real price)
absent vs zero           → a change
50 vs "50"               → not a change  (compared on raw value)
APPROVED                 → stage "Apply"  (never "Saved")
unrecognised status      → earliest stage (unknown progress must not read as progress)
2026-12-14T23:30Z        → "15 Dec 2026 · 00:30 WAT"  (date boundary crossed, not reused from UTC)
```

## 4. Ledger and Support

**F07** — the existing ledger screen is materially richer than the frame (server-side reference
search, scoped chart of accounts, journal audit, governed reversal). Nothing was removed to match a
drawing; the frame's framing and its "no general journal list assumed" constraint were adopted.

**S01** — the frame's operative rule is its disclosure note, not its layout. Checking that rule
against the code rather than restating it: this queue's `search` parameter *is* sent to the server,
so a server-wide claim is true for that control; the customer/Agent context filter is not
server-wide. The note names the difference instead of applying one blanket caveat that would be wrong
in one direction and vague in the other.

**Dependency #8 narrowed.** I had recorded "no staff directory for support assignment" as blocking.
`GET /internal/support/assignable-staff` exists and the screen already uses it, failing honestly when
unavailable. S01 is not blocked by it.

---

## Role/function evidence recorded while driving these screens

Commercial authoring is narrower than expected: FINANCE_PREPARER and FINANCE_CONTROLLER hold
`fee_rule.create`/`modify`, `commission_rule.create`, `reward_rule.create`. SUPER_ADMIN,
ADMINISTRATOR and OPERATIONS hold **none**. The existing gate renders "Authoring unavailable" rather
than a dead button, and no role was granted anything to make the check convenient.

---

## 5. Two defects the framing work exposed

Neither was visible to `tsc`, and neither was a styling preference.

**A missing level-one heading.** `AgentNetworkScreen`'s page title was an `<h2>` inside a
hand-rolled `<header>`. Screen-reader heading navigation began at level two and the page never named
itself as the document heading. It looked correct, which is why it survived every visual review. I
then swept every screen routed from `Layout.tsx`: no others are missing a heading, and the files that
remain without one are sub-components where an `<h1>` would be wrong.

**A layout defect introduced by my own first attempt.** On N01 I added the crumb, title and note as
three siblings inside a `justify-content:space-between` flex row. The `<h1>` was pushed to the far
right, a long way from its own crumb and lede. Grouped into a single flex child.

## 6. Claims I tested rather than asserted

**Institution scope (I01).** The frame warns never to expose all institutions as a fallback. Reading
the controller suggested the server scopes the list; I checked against the running API instead, same
endpoint, no filter parameters sent:

```
SUPER_ADMIN  (platform authority)                 → 200, 3 institutions
OPERATIONS   (holds institution.view, no assign)  → 200, 0 institutions
```

**Support queue controls (S01).** My first draft of the disclosure note was wrong — I had reasoned
from the endpoint surface and claimed no server-side search existed, when the screen has always sent
its `search` parameter to the server. The note now names the split correctly: search is server-side,
customer/Agent context narrowing is local.

**Correction: I renamed the wrong screen.** I initially treated the paginated list as F01 and renamed
its title and nav entry to "Transaction investigation". F01 is the two-column exact-lookup trace
surface, not the list. A regression test caught it and the rename was reverted. The near-miss is
worth recording: copying F01's "no global listing promised" onto a screen backed by a real paginated
endpoint would have understated a working capability and warned an operator away from a page that
does what they need.

## 7. Coverage measurement over the whole navigation

Every destination was driven in a real browser and checked for a two-segment breadcrumb and a
level-one heading. The first pass found two destinations still wrong — Customer classes (bare `<h1>`,
no crumb in either the entitled or the restricted branch) and Monnify credentials (**no `<h1>` at
all**; its page title was an `<h2>`, the same defect class as the agent network screen).

After the fixes: **32 of 32 destinations carry a breadcrumb and an `<h1>`.** The two the script still
flags are script artifacts, not product gaps: the dashboard is the root surface (with an `<h1>`), and
dashboard settings is reached through the account menu, which collapsed mid-run.

## 8. P05 wiring — why not the obvious screen

The checker inbox was the obvious host for the CURRENT/PROPOSED table. It cannot populate CURRENT:
the approval payload carries `requestDetails` (proposed values only), and nothing in that response
exposes the saved rule's current values. Rendering it there would have meant a blank CURRENT column or
a "Not configured" for fields that are configured — either one misleads the approver about the exact
thing they are being asked to confirm.

The authoring drawer's review step in MODIFY mode holds both the saved `record` and the values about
to be submitted, so the maker now sees the same comparison the checker will reason about. It is
deliberately absent for a create: every CURRENT cell would read "Not configured", implying a rule
already existed.

Two defects fell out of wiring it, both fixed:
- The authoring spec labels effective fields "(UTC, inclusive)" while this drawer renders instants in
  the operator's zone. The table printed that label beside a value reading `23:15 WAT` — a
  contradiction on the one field where an hour changes which day a fee applies.
- `buildModifyPayload` deletes every key in `IMMUTABLE_ON_MODIFY` and `buildAuthoringPayload` drops
  empties rather than sending nulls, so a row can show a difference the submitted proposal will not
  carry. The table now states how many fields are fixed and that only modifiable fields, the reason
  and the loaded version are submitted.

## Still open

Backend/authority dependencies #2–#8 in `APPROVED-PACKAGE-INVENTORY.md` — no Agent-class funding
capability read, no wallet-attribution read, no checker-facing business-name projection, no global
maker list, no prepare-time pricing contract, no write contracts for the conditional layouts
(customer class, institution create, tier policy, KYC provider, limit profile), and no staff list
outside the governed support endpoint. Each is implemented as an honest unavailable state.

Production deployment, provider activation and real notification delivery remain outside what
frontend work can close.
