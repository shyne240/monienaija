# Issue #85 — a supported recheck for a `CONFIGURATION_REVIEW` hold

**Can an operator clear this hold from Customer 360?** Yes, once the configuration is actually complete — and only then. Before this change the screen said, correctly, that _"No supported action lifts a CONFIGURATION_REVIEW restriction today"_, and the only way out was an out-of-band tier re-evaluation.

Everything below comes from real Chromium (HeadlessChrome 153) driving the **production Admin Web bundle** against the **real Nest `AppModule`** and a **disposable PostgreSQL** database. Each case is its own browser context with its own workforce sign-in. Names are synthetic, the phone number is masked, and the identifiers belong to one discarded database.

Driver: [`scripts/issue-85-configuration-recovery-acceptance.cjs`](../../../../scripts/issue-85-configuration-recovery-acceptance.cjs) · machine-readable run: [`issue-85-browser-result.json`](issue-85-browser-result.json)

Captures are framed from the profile heading down to the readiness review, so the surrounding cards — governance, class of service, configuration recovery, eligibility, activation readiness — are shown together rather than cropped to a single card.

## The six checks

| Check                       | What the operator saw                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | What the database and audit say                                                                                                                                                                                   | Capture                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Baseline**                | The integration tip's own bundle, served against this same database: no recovery card in the DOM, and the review panel still says no supported action exists.                                                                                                                                                                                                                                                                                                                                   | —                                                                                                                                                                                                                 | [01](shots/01-baseline-tip-no-supported-action.png)                                                                        |
| **A — incomplete**          | Fees removed for both products. The card says the configuration is incomplete, lists _"Wallet to Cash: no effective fee rule is configured"_ and _"Wallet Transfer: no effective fee rule is configured"_, offers no recheck, and says the recheck is refused while the configuration is incomplete. The transaction card points at **Configuration recovery below** and names `customer.manage_classes`, and the requirement row sends the operator to the same control — never to activation. | `configurationComplete=false`; a direct `POST` bypassing the card gets **409** `CONFIGURATION_STILL_INCOMPLETE`; the row stays at version 1; the refusal is recorded as `RECHECK_EVALUATED` `REFUSED_INCOMPLETE`. | [02](shots/02-a-incomplete-still-blocked.png) · [03 cards together](shots/03-a-incomplete-cards-together.png)              |
| **B — authorized clear**    | A `CUSTOMER_SERVICE` operator holding `customer.manage_classes` (not `customer.activate`) runs the recheck and gets "Recheck passed. The CONFIGURATION*REVIEW restriction has been cleared…". Transactions are still blocked, and the card now quotes the gate's own reason and names the readiness requirements that still fail — \_Identity verified by an approved provider*, _Financial eligibility policy in force_, _Wallet provisioned_ — instead of blaming activation.                 | Row `is_active=false`, version 1 → 2. Staff activation and the readiness card are unchanged: a restriction changed, not an activation.                                                                            | [04](shots/04-b-cleared-by-authorized-operator.png) · [05 cards together](shots/05-b-cleared-cards-together.png)           |
| **C — unauthorized**        | `OPERATIONS` (holds `customer.activate`, not `customer.manage_classes`) is offered no recheck and is told the missing permission by name. Read-only `FINANCE_AUDITOR` is likewise offered nothing.                                                                                                                                                                                                                                                                                              | Two distinct real denials: **403** `FUNCTION_MISSING`, then **403** "Read-only principal may not perform this operation". The hold survives both; the row version never moves.                                    | [06](shots/06-c1-unauthorized-operator.png)                                                                                |
| **D — another restriction** | A disposable `FROZEN` row sits beside the hold. The card names it before the operator acts and again after the clear (_"A frozen restriction is also in force and is not cleared here"_), and says the recheck clears only the configuration restriction.                                                                                                                                                                                                                                       | `CONFIGURATION_REVIEW` inactive, `FROZEN` **still active**; `registration-review` still refuses. One restriction was cleared, not the customer.                                                                   | [07 cards together](shots/07-d-other-restriction-cards-together.png) · [08](shots/08-d-other-restriction-still-blocks.png) |
| **E — fresh session**       | A new context and a new sign-in read "No configuration hold", with no recheck offered. The governance card records no eligibility decision and says nothing is required of it; the transaction card still reads **BLOCKED** with the gate's own reason, sends the operator to the unmet KYC requirement named below, and says reloading _only re-reads the result_ rather than sending them back to the page they are already on.                                                               | The audit read for the restriction row returns `CLEARED` with the operator's principal and the operator's own reason, at version 2 — attributable, not merely absent from the screen.                             | [09](shots/09-e-fresh-session-cleared.png)                                                                                 |

No console errors were recorded in any of the six sessions.

## Verified on the combined tree

These captures were taken on the **merged** tree, not on the branch alone: commit `522bbda0`, tree `8abc3681`, whose parents are the branch head `139f8981` and the integration tip `5c2a9f93`. The tip had moved 20 commits ahead (PRs #88–#93) since the last run, so the six checks were re-run against a database migrated to the combined head rather than assumed still valid.

Two things this run confirms beyond the earlier passes:

- **The clear is surgical.** After the recheck, the restriction rows are `CONFIGURATION_REVIEW is_active=false version=2` and `FROZEN is_active=true version=1` — the configuration hold cleared once, and the unrelated hold untouched. Staff activation reads "Complete / Activated. Lifecycle status is ACTIVE." on every screen that shows it.
- **The cleared screen names a section the operator can find.** The governance card used to say _"the transaction card above holds the reason"_ — there is no card above it that answers that question. It now says _"Transaction access in the registration review below holds the reason"_, which is the label printed on the section itself, and the acceptance driver fails if the relative phrasing returns.

## What the copy had to stop saying

For a customer who is already **ACTIVE**, activation has nothing left to govern. Three sentences on this page broke that rule and are pinned by tests now:

1. The review panel told an ACTIVE customer's operator that _"staff activation is refused"_ and to _"re-open this review"_. It now names the missing configuration, points at the recheck in Configuration recovery, and names `customer.manage_classes` as the permission that recheck needs.
2. The governance card offered `customer.activate` as the way to lift a restriction. It is offered only when activation is genuinely outstanding; otherwise it names what actually resolves a restriction.
3. After a successful recheck the recovery card said nothing, so the operator read _"cleared"_ next to _"transactions blocked"_ with no explanation. It now quotes the gate's own reason and lists the readiness requirements that still fail — as a sentence, not _"A and B and C"_ — or says plainly that it cannot see the cause, rather than inventing one.

`customer.manage_classes` for the recheck and `customer.view` for the status surface are the permissions already in force. Nothing here adds a policy, grant, approval or migration, and staff activation behaves exactly as before.

## Read the baseline narrowly

The baseline server runs _this_ build's `dist/app.module` behind the integration tip's **bundle**. So check 1 is evidence about the **screen** — the tip's bundle has no recovery card and still tells the operator nothing here lifts the hold — and is **not** a claim about the tip's route table.

## Authorization was already decided

The recheck is authorized by the existing `customer.manage_classes` policy (`OPERATOR` / `PRIVILEGED` principal types, read-only principals refused), and the status surface by `customer.view`. No function, role, grant, approval or migration was added for this change, and the refusal path adds no write of its own.

## Reproduce

```sh
npm ci
npm ci --prefix apps/admin-web
npm run build
ADMIN_WEB_API_BASE_URL=/api/v1 npm run build --prefix apps/admin-web
# serve the bundle + real AppModule on a disposable database:
node scripts/tier1-admin-web-server.cjs <bundle dir>
LD_LIBRARY_PATH=<chromium libs> node scripts/issue-85-configuration-recovery-acceptance.cjs
```

The driver creates its own fixture, seeds the four sign-ins, and rewrites the captures in this folder. It needs a disposable database only — no real accounts, provider connections or credentials.
