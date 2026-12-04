# Branded printable wallet statement (Customer 360)

**Status: draft, unmerged.** Authorized staff pick a customer wallet and a Lagos date range in
Customer 360 and download a printable A4 PDF statement. The statement carries the MonieNaija brand
mark, the customer's name, the wallet's **own verified phone number** under the label "Wallet
number", the period, reconciled opening/closing balances and the posted transactions in between.

- Targets PR #23's branch (`arena/19545571-monienaija`) alongside the CSV export work, in its own
  commits. Once #23 merges, retarget to `arena/5-main-web-integration`.
- Base SHA: #23 head `b6fa3648e61c0bf38856f2e574d131681e2077b0`.
- Deliberately out of scope: emailing statements, statement archives, mobile apps, and any change to
  the existing local accounts or passwords.

## Where it lives

| Layer                                                | File                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Route                                                | `src/admin/admin-customer.controller.ts` — `GET internal/customers/:id/wallets/:walletId/statement` and `…/statement.pdf` |
| Period/Lagos rules, masking, formatting              | `src/admin/wallet-statement/wallet-statement.format.ts`                                                                   |
| Ledger reconciliation                                | `src/admin/wallet-statement/wallet-statement.service.ts`                                                                  |
| Transaction type (recorded source → label)           | `src/admin/wallet-statement/wallet-statement-transaction-type.ts`                                                         |
| PDF drawing                                          | `src/admin/wallet-statement/wallet-statement.pdf.ts`                                                                      |
| Wallet number (verified phone of the wallet's owner) | `src/admin/wallet-statement/wallet-statement-wallet-number.ts`                                                            |
| Customer name lookup + render orchestration          | `src/admin/wallet-statement/wallet-statement-render.service.ts`                                                           |
| UI                                                   | `apps/admin-web/src/screens/authenticated/WalletStatementPanel.tsx` (inside the wallet drawer)                            |
| Integration suite                                    | `test/wallet-statement-pdf.integration.spec.ts`                                                                           |
| Browser acceptance                                   | `scripts/wallet-statement-acceptance.cjs`                                                                                 |

## The balance rule

The ledger remains the only balance authority. The service reads the wallet's ledger account and
folds its **posted** lines; nothing is recomputed from wallet rows, cached totals or request state.

| Concern            | Rule                                                                               |
| ------------------ | ---------------------------------------------------------------------------------- |
| Opening balance    | Signed sum of every posted line **strictly before** `from`                         |
| Rows               | Posted lines in the half-open window `[from, to)`, oldest first                    |
| Running balance    | Opening plus each row in order, carried per row                                    |
| Closing balance    | Opening plus the period's rows, and asserted equal to the ledger's balance at `to` |
| Credits / debits   | Signed split of the period's lines, printed separately                             |
| Ledger unavailable | `Unavailable` — never `0`, never a guess                                           |

## Transaction type

Each row also prints a **Type**: what the operation that posted the entry recorded. The ledger
journal itself carries no product type, so the type is read from the records that name it:

| Recorded source                                                    | Printed type       |
| ------------------------------------------------------------------ | ------------------ |
| `ledger_journals.reversal_of_journal_id` set                       | `Reversal`         |
| `ledger_journals.metadata->>'canonicalService'` = `CASH_IN`        | `Cash deposit`     |
| … = `CASH_OUT`                                                     | `Cash withdrawal`  |
| `transfers.journal_id`                                             | `Wallet transfer`  |
| `financial_commitments` reservation/resolution journal             | `Bank withdrawal`  |
| `inbound_funding_receipts` (credited) / `banking_inbound_payments` | `Bank deposit`     |
| `agent_float_funding_receipts` / `agent_funding_requests` (FUND)   | `Agent funding`    |
| `agent_funding_requests` (DEFUND)                                  | `Agent defunding`  |
| `customer_funding_requests`                                        | `Customer funding` |
| `cash_to_cash_transfers`                                           | `Cash to cash`     |

Where none of those records establishes a type, the row prints **“Type not recorded.”** — the honest
statement that the platform recorded none. The type is never inferred from the narration, the
reference prefix or the debit/credit direction: a credit can be a cash deposit, a bank deposit, agent
funding or a reversal, and the acceptance run deliberately narrates rows one way while recording
another to prove the document follows the record. A reversal outranks the product of the journal it
reverses, because a reversal inherits the original journal's metadata.

## Wallet number

The statement identifies the wallet by the number its owner verified, printed under the label
**Wallet number** beside the account holder's name — on screen in the drawer and on page 1 of the
PDF, with the same line repeated in the page header so a detached page still says which wallet it
belongs to.

It used to print `•••• F356`: the last four characters of the wallet's UUID. That is an internal
identifier wearing a mask, not a wallet number, so it is gone from both surfaces (it survives only in
the audit row, which is where an internal id belongs).

| Step                                 | What the platform actually does                                                                                                                                                                                                                              | Where                                                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wallet creation                      | writes `wallet_accounts(id, customer_id, currency, status, ledger_account_id)` — there is **no phone column on a wallet**; a customer wallet is gated on financial eligibility first                                                                         | `src/wallet/wallet.service.ts`, `src/kyc-verification/customer-financial-eligibility.service.ts`                                                                          |
| The table that looks like the answer | `customer_wallets` has a UUID foreign key to `customers`, but nothing in the product writes to it, so joining it returns no rows for any wallet the platform creates                                                                                         | `src/migrations/1785753600011-…`, no writer in `src/`                                                                                                                     |
| Wallet → owner                       | `wallet_accounts.customer_id` (text) = `customers.id::text` — the same association `RecipientResolutionService` walks in reverse when it turns a phone number into a customer, then into a wallet                                                            | `src/admin/wallet-statement/wallet-statement.service.ts`, `src/agent/recipient-resolution.service.ts`                                                                     |
| Owner → number                       | `customer_contact_methods` where `type = 'PHONE'`, `verified_at IS NOT NULL`, `deleted_at IS NULL`                                                                                                                                                           | `src/admin/wallet-statement/wallet-statement-wallet-number.ts`                                                                                                            |
| Which of several                     | the verified **primary** one — the platform's identification rule. Eligibility requires exactly one verified primary phone before a wallet can exist, and C2C claim authorisation, credential recovery and activation readiness read the same predicate      | `customer-financial-eligibility.service.ts`, `cash-to-cash-claim-authorization.ts`, `customer-credential-recovery.service.ts`, `customer-activation-readiness.service.ts` |
| Deliberately not copied              | the notification resolver's SMS destination falls back to a non-primary verified number (`ORDER BY is_primary DESC, verified_at DESC, created_at ASC`) — a number that can reach the customer but does not identify them, so the statement does not print it | `src/notification/notification-channel-resolver.service.ts`                                                                                                               |
| Printed form                         | the stored E.164 value verbatim (`+2348031234567`); `normalized_value` is the canonical 10-digit used for matching, not for display                                                                                                                          | `src/customer/customer.service.ts`                                                                                                                                        |
| No number                            | `Wallet number unavailable.` — one sentence, on every surface, never a blank or a fragment of an id                                                                                                                                                          | `wallet-statement-wallet-number.ts`                                                                                                                                       |

Nothing is snapshotted onto the wallet and nothing is cached: the contact rows are re-read by the
request that renders the preview or the PDF. `CustomerService.updateContactMethod` is the only way a
contact changes, and it nulls `verified_at` whenever a contact's value changes, so an unproven change
makes the number unavailable rather than leaving a stale one on the page, and a re-verified change
appears on the next document.

The acceptance run seeds a verified primary number, a newer verified secondary one, a newer unverified
one, a verified number belonging to a different customer, and a wallet whose owner has only an
unverified number. It then drives the real contact-change paths: an unproven value change (the
statement must say unavailable), a real OTP request + code check + single-use token consumed by
`updateContactMethod` (the statement must print the new number in the preview and the PDF), the same
owner's second wallet in another institution (same number), and a different owner's wallet (their own
number).

## Lagos day boundaries

A business day in this product is a Lagos day (`UTC+01:00`, no DST), so the statement agrees with the
rest of the admin surface rather than using UTC:

- `from=2026-10-01` → the ledger window starts `2026-09-30T23:00:00Z` (00:00 Lagos 1 October).
- `to=2026-10-31` is **exclusive**, ending at `2026-10-31T23:00:00Z` (00:00 Lagos 1 November).
- `2026-09-30T22:59:59.999999Z` is 23:59:59.999999 Lagos on 30 September, so it belongs to a
  September statement and to the opening balance of an October one.

The integration suite proves this with real postings a microsecond either side of both boundaries,
plus a single-day 30 September statement whose closing equals 1 October's opening.

## Limits and refusals

| Case                                               | Result                                          |
| -------------------------------------------------- | ----------------------------------------------- |
| Period longer than **366 Lagos days**              | `400`, before any ledger read                   |
| Malformed, reversed or missing dates               | `400`                                           |
| More than **2,000** posted rows in the period      | `413` with a narrow-your-range message; no file |
| Wallet does not belong to the customer in the path | `404` (no existence oracle)                     |
| Caller lacks `customer.view_wallets`               | `403`                                           |
| Anonymous                                          | `401`                                           |

## Access control

The route policy is `WORKFORCE_SESSION`, `resourceType: internal-route`, principal types
`SUPPORT`/`OPERATOR`/`SERVICE`/`PRIVILEGED`, `customerAccess: NONE` — so the controller enforces
wallet and institution access itself:

1. the caller must hold the function `customer.view_wallets`;
2. the wallet must be attributed to the customer named in the path;
3. an **institution** principal must hold an `ACTIVE` `workforce_institution_assignments` row for the
   wallet's institution;
4. an **unattributed** wallet is readable by platform staff only.

A wallet in another institution answers exactly as a wallet that does not exist, so the endpoint
cannot be used to probe for wallets outside the caller's scope.

## Audit

Every attempt — success, refusal and denial — writes one `audit_events` row through the existing
`AuditService`: actor principal, customer, wallet, period, format (`PREVIEW`/`PDF`), outcome and row
count. If the audit write fails the request fails, so a statement is never produced without its
record.

## The document

- A4, pdfkit, embedded DejaVu fonts (so customer names outside Latin-1 still print).
- **Descriptions wrap to two lines before anything is cut**: a narration that used to print as
  `Cash deposit via…` now reads `Cash deposit via agent POS / terminal, Sabon Gari…`. Only past two
  lines does the second line end in an ellipsis, and a row grows to hold the lines it uses.
- **A row is sized by its tallest cell and never split**: reference, type and description are measured
  before the page break is evaluated, so a row that does not fit moves whole to the next page with all
  of its lines, and the last row on a page always sits above the footer band.
- Brand mark and product line on **every** page; the table header repeats; a row is never split
  across a page break.
- Footer: `Page n of m` (two-pass render, so the count is exact) and a short statement reference
  `STMT-XXXXXXXX`.
- The raw wallet UUID appears **nowhere** — not on the page, not in the PDF metadata (asserted by
  parsing the file's own `/Producer`/`/Title` objects), and not as a masked tail either: the wallet is
  named by its verified phone number instead.
- The drawer preview prints the same identity — account holder and wallet number — from the same
  server projection the PDF is rendered from, so the two cannot disagree.

## Verification

- `test/wallet-statement-pdf.integration.spec.ts` — fully migrated disposable PostgreSQL, real
  `AppModule`, real workforce sign-in, **8 tests** (including a recorded `CASH_IN` beside 61 rows
  that record nothing).
- `scripts/wallet-statement-acceptance.cjs --browser` — real Chromium: signs in, opens a customer,
  opens the wallet, picks the period, downloads the PDF, **reopens the saved file** with pdf.js and
  raster-decodes every page — **20 checks** on a mixed statement (cash deposits, cash withdrawals, a
  wallet transfer, a reversal, unreported rows, short and over-long narrations, and references longer
  than their column), plus the wallet-number cases (verified primary, verified secondary, unverified,
  another customer's number, a wallet with no verified number at all, an unproven contact change, an
  OTP-verified contact change and a second wallet of the same owner) — **25 checks**. Evidence in
  [`evidence/`](evidence/): the sample PDF, the no-number PDF, page images, the drawer preview and
  `acceptance.json` (commit, timestamp and every check).

Run the browser acceptance against a Vite dev server pointed at the script's API port:

```bash
cd apps/admin-web && ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:3097 npx vite --port 5174 --host 0.0.0.0
STMT_ACCEPTANCE_SPA_ORIGIN=http://127.0.0.1:5174 LD_LIBRARY_PATH=/tmp/al2023/lib \
  node scripts/wallet-statement-acceptance.cjs --browser
```

## Known limits of this evidence

Synthetic business rows on a disposable cluster; the read path, sessions, guards, ledger and audit
are real. The PDF is inspected by pdf.js rasterisation and by parsing its metadata — no physical
printer was used, and print layout is verified structurally (A4 page box, margins, repeated header,
no split rows). Chromium is the npm serverless build, not Safari or a handset. Nothing here implies a
production deployment, approval or merge.
