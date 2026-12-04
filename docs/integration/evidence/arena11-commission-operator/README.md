# Commission operator replay: proposal → configured rule

Start from **Products & pricing → Commission rules**. This exercise is about configuring a rule, not running cash-in, earning a commission or paying an agent. All business names and amounts in the replay are disposable test data.

## Why a fix

On the integration merge of #71 (`765f2a4ac3194d3e37b9d811cf96e8a533bf210a`), a stock Finance Preparer saw product-code, agent-UUID and basis-point inputs. The maker drawer closed on submit; the Controller could approve and explicitly execute, but the receipt did not link to the saved rule. A fresh preparer could inspect the correct record **if they already knew its ID**. Its 125-bps and zero-priority edit controls were populated; the defect was not loss of the stored numbers.

The commission path now uses business units and an explicit target choice. The bounded agent search uses the existing commission maker role, function and assurance, the approved origin application's business name and current institution reach. It does not grant or read an agent profile. Named rule/proposal readback is contextual, not an ID-to-name directory. Presentation labels never become part of the governed payload. Original proposal details govern Apply. A uniquely recorded creation result in the same transaction identifies the saved rule; historical creates without that evidence do not acquire guessed links.

## Reproduce privately

On non-root Linux x64, use a clean `.env`-free checkout, Node 22, PostgreSQL/Chromium system libraries and a local Chromium executable compatible with Playwright. Do **not** use an existing database, provider credentials, real users or real customer data.

```sh
npm ci
npm ci --prefix apps/admin-web
npm run build
ADMIN_WEB_API_BASE_URL=/api/v1 npm run build --prefix apps/admin-web
# Install Chromium with npx playwright install chromium, or set FEE_CHROMIUM_PATH.
FEE_PREVIEW_CONFIRM=synthetic-only bash scripts/fee-operator/preview.sh --verify-commission
```

This reuses the released fee harness for a fresh loopback PostgreSQL cluster, migrations, stock staff credentials and same-origin API. It runs `scripts/commission-operator/browser.cjs` in real Chromium and discards the cluster. `FEE_EVIDENCE_DIR` overrides the private output directory. The fee replay is still `--verify`.

1. The stock **Finance Preparer** (no `agent.view`) chooses **Cash to Wallet**, recipient type **Agent** and **One agent → Demo Kofar Wambai Kiosk**. First review a ₦50.25 fixed amount and go back **without submitting**. Then propose **1.25% of the transaction amount before fees**, NGN, explicit priority **0**, active, from 15 January 2026 noon Lagos / 11:00 UTC, no end date.
2. Validate the maker receipt against `REQUESTED` and zero new rules. In another profile the independent **Finance Controller** finds the proposal by its terms. **Approve** produces `APPROVED`, still zero rules. **Apply approved commission** produces `CONSUMED`, one v1 rule and an application receipt. Confirm the exact agent, 125 bps, 0 priority and schedule in PostgreSQL.
3. Close both profiles. A fresh controller starts at **Approvals → Applied / completed**, chooses by visible terms and opens the saved v1 result. A fresh preparer finds the named registry row via **Commission rules** and sees **1.25** and **0** in the edit controls. Close without submitting a change. Compare IDs to the actual Apply result *after* choosing; IDs change every run.
4. In **Preview**, resolve the same agent and product for an example ₦10,000.00 (1,000,000 minor units). Check the allocation amount, recipient, exact rule/version and `accrualPosted: false`. Compare journal, decision snapshot and external settlement row counts before/after. Those checks do not verify a real earning, accounting treatment or payout.
5. Controls: the maker cannot open the checker presentation; a Finance Auditor cannot use the maker search. A separate, final fixture step narrows the maker's institutional reach without changing grants: the direct agent is absent from search and the pre-existing registry read no longer supplies its name. This is a **name** boundary, not a claim that `commission_rule.view` itself was revoked.

Scope: the named picker is for individual agents; this is not an aggregator/class search or tier editor. No changes to resolver precedence, rates in production, posting, settlement, grants or limits.
