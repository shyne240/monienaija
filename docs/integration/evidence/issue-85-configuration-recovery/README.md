# Issue #85 — a supported recheck for a `CONFIGURATION_REVIEW` hold

**Can an operator clear this hold from Customer 360?** Yes, once the configuration is actually complete — and only then. Before this change the screen said, correctly, that *"No supported action lifts a CONFIGURATION_REVIEW restriction today"*, and the only way out was an out-of-band tier re-evaluation.

Everything below comes from real Chromium (HeadlessChrome 153) driving the **production Admin Web bundle** against the **real Nest `AppModule`** and a **disposable PostgreSQL** database. Each case is its own browser context with its own workforce sign-in. Names are synthetic, the phone number is masked, and the identifiers belong to one discarded database.

Driver: [`scripts/issue-85-configuration-recovery-acceptance.cjs`](../../../../scripts/issue-85-configuration-recovery-acceptance.cjs) · machine-readable run: [`issue-85-browser-result.json`](issue-85-browser-result.json)

## The six checks

| Check | What the operator saw | What the database and audit say | Capture |
| --- | --- | --- | --- |
| **Baseline** | The integration tip's own bundle, served against this same database: no recovery card in the DOM, and the review panel still says no supported action exists. | — | [01](shots/01-baseline-tip-no-supported-action.png) |
| **A — incomplete** | Fees removed for both products. The card says the configuration is incomplete, lists *"Wallet to Cash: no effective fee rule is configured"* and *"Wallet Transfer: no effective fee rule is configured"*, offers no recheck, and says the recheck is refused while the configuration is incomplete. | `configurationComplete=false`; a direct `POST` bypassing the card gets **409** `CONFIGURATION_STILL_INCOMPLETE`; the row stays at version 1; the refusal is recorded as `RECHECK_EVALUATED` `REFUSED_INCOMPLETE`. | [02](shots/02-a-incomplete-still-blocked.png) |
| **B — authorized clear** | A `CUSTOMER_SERVICE` operator holding `customer.manage_classes` (not `customer.activate`) runs the recheck and gets "Recheck passed. The CONFIGURATION_REVIEW restriction has been cleared…" | Row `is_active=false`, version 1 → 2. Staff activation and the readiness card are unchanged: a restriction changed, not an activation. | [03](shots/03-b-cleared-by-authorized-operator.png) |
| **C — unauthorized** | `OPERATIONS` (holds `customer.activate`, not `customer.manage_classes`) is offered no recheck and is told the missing permission by name. Read-only `FINANCE_AUDITOR` is likewise offered nothing. | Two distinct real denials: **403** `FUNCTION_MISSING`, then **403** "Read-only principal may not perform this operation". The hold survives both; the row version never moves. | [04](shots/04-c1-unauthorized-operator.png) |
| **D — another restriction** | A disposable `FROZEN` row sits beside the hold. The card names it before the operator acts and again after the clear, and says the recheck clears only the configuration restriction. | `CONFIGURATION_REVIEW` inactive, `FROZEN` **still active**; `registration-review` still refuses. One restriction was cleared, not the customer. | [05](shots/05-d-other-restriction-still-blocks.png) |
| **E — fresh session** | A new context and a new sign-in read "No configuration hold", with no recheck offered. | The audit read for the restriction row returns `CLEARED` with the operator's principal and the operator's own reason, at version 2 — attributable, not merely absent from the screen. | [06](shots/06-e-fresh-session-cleared.png) |

No console errors were recorded in any of the six sessions.

## Read the baseline narrowly

The baseline server runs *this* build's `dist/app.module` behind the integration tip's **bundle**. So check 1 is evidence about the **screen** — the tip's bundle has no recovery card and still tells the operator nothing here lifts the hold — and is **not** a claim about the tip's route table.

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
