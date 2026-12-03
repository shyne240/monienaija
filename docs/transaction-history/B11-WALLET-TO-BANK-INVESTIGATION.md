# B11 — Wallet → Bank investigation workflow

Arena 3 / B11. Tested tree: **`0f7cce698faa285cdf6890194e9e5ea15f31e6a5`** (branch
`arena/5-main-web-integration` at the time this slice started). Base recorded before any edit;
the fix and evidence below sit on top of it.

The Admin Web operator audit
([ADMIN-WEB-AUDIT-AND-PROPOSED-V1-SCOPE.md](../../V1/ADMIN-WEB-AUDIT-AND-PROPOSED-V1-SCOPE.md))
recorded that the Wallet → Bank filter opened but **staff never opened a positive Wallet → Bank
detail**. This slice runs that journey end to end and reports what it found: the read side works, and
the return link from the journal did not.

---

## 1. What was wrong

An operator investigating a Wallet → Bank opens the transaction, reads the amount and status, then
follows the journal link to check the posting. From that journal there was **no way back**.

`FinanceOperationsService.sourceFor()` — the resolver behind the journal's "Source transaction" row —
covered `transfers`, `deposits`, `withdrawals`, `customer_funding_requests`, `agent_funding_requests`,
`cash_to_cash_transfers` and the bank-inbound tables. It had **no `financial_commitments` branch**.

`withdrawals.journal_id` looks like it should cover the gap, and it does not: it is written only when
settlement completes. A Wallet → Bank that is still `RESERVED` — which is every Wallet → Bank a
deployed process can produce today, see §4 — resolves no source at all. The ledger correctly showed:

```
Source transaction: No source transaction linked
```

and offered nothing to click. The operator's only route back was the browser's Back button, which
loses the investigation context.

`transaction-history-link.ts` had a matching gap: `WALLET_TO_BANK` was absent from
`UnifiedTransactionHistoryType` and from `resolveTransactionHistoryLink()`. Even with a source row
resolved, the adapter would have refused to build the link.

## 2. What changed

Three files, all additive:

| File | Change |
| --- | --- |
| `src/finance-operations/finance-operations.types.ts` | `WALLET_TO_BANK` added to `JournalSourceType`. |
| `src/finance-operations/finance-operations.service.ts` | New `walletToBankSource()`; `sourceFor()` consults it; `WALLET_TO_BANK` added to the `navigable` allow-list. |
| `apps/admin-web/src/screens/authenticated/transaction-history-link.ts` | `WALLET_TO_BANK` added to the type union and to `resolveTransactionHistoryLink()`. |

The resolver links **both** commitment journals, resolution side first:

```sql
SELECT fc.id::text AS id,
       COALESCE(bo.operation_reference, fc.id::text) AS reference,
       fc.state::text AS status,
       COALESCE(fc.resolved_at, fc.created_at) AS created_at
  FROM financial_commitments fc
  LEFT JOIN LATERAL (
    SELECT b.operation_reference FROM banking_outbound_operations b
     WHERE b.external_operation_id = fc.external_operation_id
     ORDER BY b.created_at, b.id LIMIT 1
  ) bo ON true
 WHERE fc.resolution_journal_id = $1 OR fc.reservation_journal_id = $1
 ORDER BY (fc.resolution_journal_id = $1) DESC
 LIMIT 1
```

Three deliberate properties:

1. **Both journals, resolution first.** A pending transfer is reachable from its reservation journal;
   a settled one is attributed by the journal settlement actually wrote. Checking only the
   reservation side would leave a settled transfer attributed to a superseded posting.
2. **The published reference.** `COALESCE(operation_reference, commitment id)` is the same expression
   `HISTORY_SQL` uses, so the journal's source row and the History row name one transaction with one
   identifier. The operator is not asked to reconcile two IDs.
3. **`withdrawals.journal_id` is not the link.** It is null while an investigation is most likely, and
   a withdrawal row cannot say whether money moved.

`navigable: true` is set only because the adapter now maps the type — the flag is a promise that the
console can open the record, not an inference from the reference prefix.

No shared component, route, migration, grant or scope was changed. The `WALLET_TO_BANK` row
projection in `HISTORY_SQL` is untouched.

## 3. The journey, as staff run it

Everything here is a click, a keystroke or a read of rendered text in real Chromium against
disposable migrated PostgreSQL. Fixture setup is §5, separately.

| Step | What staff do | Rendered result |
| --- | --- | --- |
| 1 | Sign in as `FINANCE_AUDITOR`, **Money → Transfers** | Transaction History workspace |
| 2 | Type `Wallet to Bank`, paste the business reference, **Apply filters** | One row: `Wallet to Bank`, `RESERVED`, `₦2,500.00` |
| 3 | **View details** | Drawer: reference as heading, `Wallet to Bank`, `RESERVED`, `₦2,500.00`, `Completed · Lagos: Not recorded`, `Provider state: Not recorded` |
| 4 | **Open journal** | Ledger & reversals: "Linked from **WALLET TO BANK** \<reference\> (RESERVED)" and **Open unified transaction detail** |
| 5 | **Open unified transaction detail** | Back on the same transaction — same hash, same reference, same status |
| 6 | Reload | Same record, status and amount from the saved URL |
| 7 | Second independent browser, own login | Same record, status, amount; the journal is reachable there too |

The drawer also states, unprompted, that *"A recorded lifecycle state is not proof of external
settlement."* For a `RESERVED` transfer that is the correct reading and the reason the status is
shown in the operator's own vocabulary rather than as a technical outcome code.

Screenshots: [`evidence/b11-wallet-to-bank/`](evidence/b11-wallet-to-bank/).

| File | Shows |
| --- | --- |
| `01-found-by-business-reference.png` | One filtered row, type and status readable |
| `02-detail-amount-status-and-journal.png` | Detail drawer: amount, status, provider state, journal reference and **Open journal** |
| `04-journal-links-back-to-transaction.png` | **The fix**: source row + return link (identical to `08`, because the second session reaches the same journal — the point of the check) |
| `05-returned-to-same-transaction.png` | Same hash and reference after the return |
| `06-verified-after-reload.png` | Reload restores the record |
| `07-second-entitled-session.png` | Second browser: same record |
| `08-second-session-journal.png` | Second browser: journal reachable |
| `09-attribution-withdrawn-not-found.png` | Scope withdrawn: reference not found |
| `10-attribution-withdrawn-detail-denied.png` | Scope withdrawn: saved URL refused |
| `11-revoked-menu-has-no-transfers.png` | `transaction.view` withdrawn: no destination |
| `12-revoked-detail-not-rendered.png` | `transaction.view` withdrawn: saved URL renders nothing |

## 4. The posted case, stated honestly

**A Wallet → Bank cannot reach `SETTLED` in a deployed process, and no fixture here claims it in the
browser.** Two independent facts, both read from the tree:

1. `financial_commitments.state` is set to `SETTLED` only inside `ExternalSettlementService`, which
   settles only through the `EXTERNAL_OPERATION_STATUS_VERIFIER` token. The sole binding of that token
   is `UnavailableExternalOperationStatusVerifier` (`src/partner/partner.module.ts`), which always
   answers `UNAVAILABLE`. `BankingExternalOperationStatusVerifier` exists but is never bound to the
   token anywhere in `src/`.
2. `BankingCommitmentBridgeService` writes a `banking_outbound_operations` row only when the registry
   holds the authorised provider. With `BANKING_ENABLED=false` the registry is empty, so a locally
   executed commitment has no dispatch intent, no operation reference, and History reports
   `fc.id::text` as the reference.

The workflow requirement is "a pending **or unposted** case", and that is the case proved in the
browser. The settled read path is proved where its harness already exists:
`test/wallet-to-bank-lifecycle.integration.spec.ts` constructs `ExternalSettlementService` with a
deterministic verifier and drives the real settlement code. This slice extends it to assert that a
**settled** transfer resolves back from **both** its reservation and its resolution journal, with
`status: 'SETTLED'` and the banking operation reference.

A posted browser journey is therefore **remaining B11 work**; it needs the verifier wiring decided
first. Writing `SETTLED` by SQL was considered and rejected: it would invent a state no code path
produces, and the drawer would then describe a settlement that never happened.

## 5. Fixture setup — separate from what staff do

Created before any browser opens, all through real services:

- two governed institutions (the operator's and a second for the boundary cases);
- a real ACTIVE agent with an operating wallet, funded through a real ledger journal, an
  `EXTERNAL_BANK_TRANSFER` / `OUTGOING` / `DAILY_AMOUNT` limit profile, a verified `ACTIVE` bank
  beneficiary, and an agent authentication session;
- the Wallet → Bank itself through `FinancialCommitmentService.initiateForAgent` — a real
  reservation, ledger posting, fee binding, destination binding and dispatch-intent attempt;
- the 11 seeded workforce accounts, unchanged. `FINANCE_AUDITOR` is the entitled operator: it is the
  only seeded role holding `transaction.view` + `ledger.view` + `institution.attribution.view`.

Resulting state, asserted rather than assumed:

| Fact | Value | Why it matters |
| --- | --- | --- |
| `financial_commitments.state` | `RESERVED` | Authorised, unposted |
| `withdrawals.status` | `PENDING` | Not completed |
| `withdrawals.journal_id` | `NULL` | Written only at settlement |
| `financial_commitments.resolution_journal_id` | `NULL` | Settlement never ran |
| `banking_outbound_operations` rows | `0` | Registry empty; no dispatch intent |
| `commission_decision_snapshots` | `0` | PR #27 accrues at settlement only |

No SQL writes financial state. No provider transport is injected. `BANKING_ENABLED=false` throughout.

### Scope facts the fixture had to face

- **Wallet → Bank rows are platform-scoped.** Every customer and agent wallet in this tree is
  unattributed (`institution_id IS NULL`), and an attributed wallet cannot even be funded by the
  fixture: the platform settlement-asset account carries no institution and the ledger correctly
  refuses a journal that mixes an attributed account with an unattributed one
  (`Ledger account … is not attributed to the journal's institution`). The five-product matrix records
  the same thing.
- **The gate is `institution.attribution.view`, not `ledger.view`.** History widens to every row for a
  principal holding `institution.attribution.view`, and otherwise shows only rows inside the caller's
  active institution assignments. Because Wallet → Bank rows have no institution, they are visible
  only to platform-wide finance roles. `OPERATIONS` holds `transaction.view` and receives the same 404
  a nonexistent record gets.
- **The foreign-access case is proved on that flag**, not on a second institution's Wallet → Bank,
  because no such row can be produced here. A `FINANCE_AUDITOR` reads the transfer; the same account
  with `institution.attribution.view` withdrawn cannot list it by reference or open it by ID or saved
  URL, and the 404 body is byte-identical to a nonexistent record's.
- **Revocation** is proved with `transaction.view` withdrawn: the Transfers destination disappears
  from the menu and the saved URL renders no record and no reference.

## 6. What is proven

`test/b11-wallet-to-bank-investigation.integration.spec.ts`, 8/8:

| Check | Result |
| --- | --- |
| Real pending Wallet → Bank, no fabricated posted state | pass |
| Reference, amount and lifecycle readable without decoding an ID | pass |
| Reservation journal resolves back to the same commitment | pass |
| Adapter maps `WALLET_TO_BANK` to the published hash (and refuses a non-UUID id) | pass |
| Pending transfer never presented as settled or provider-confirmed | pass |
| `institution.attribution.view` withdrawn: unreachable | pass |
| Real Chromium journey from the Transaction History menu, 12 screenshots | pass |
| Evidence written separately from fixture setup | pass |

Also re-run and green after the change:

- `test/transaction-history-browser-matrix.integration.spec.ts` — its non-browser assertions were
  unaffected, but the first version of this claim was **wrong** about the browser assertions: they
  still expected the pre-B11 drawer and failed the first CI run that exercised them. See §10.
- `test/b03-agent-funding-history-return.integration.spec.ts` — 7/7, unaffected.
- `test/wallet-to-bank-lifecycle.integration.spec.ts` — 5/5, plus the new settled-return assertions.
- `test/finance-operations.service.spec.ts` — 33/33, including two new resolver cases.
- `apps/admin-web/__tests__/finance-transaction-history-link.test.ts` — 17/17, including two new
  adapter cases.
- `apps/admin-web/__tests__/{transaction-history-workspace,ledger-operations}.test.tsx` — green.
- `tsc --noEmit` clean on both the root and `apps/admin-web`.

## 7. Remaining B11 coverage

1. **Posted Wallet → Bank in the browser** — blocked on the status-verifier wiring (§4).
2. **Provider-confirmed outcome** — `providerState` / `providerReference` are null for every Wallet →
   Bank this tree can produce; the drawer's "Not recorded" is correct, not decorative.
3. **Other transaction types and the export path** — this slice covers Wallet → Bank only. Exports are
   out of B11 scope by the task definition, and the other eight TYPEs keep their own coverage.
4. **Attributed Wallet → Bank** — needs a settlement-asset account that carries an institution, or a
   different funding rail for the fixture. Until then every Wallet → Bank row is platform-scoped, which
   is a coverage limit of the product data, not of this workflow.

## 8. Operator wording — follow-up usability slice

The return link worked, but the screenshots showed the investigation still read like a database
record: the journal offered "Open unified transaction detail", the drawer led with a bare UUID and
the lifecycle code `RESERVED`, the amount was one definition in a long list, and raw investigation
keys (`principalType`, `totalDebitMinor`, `walletId`) sat in the same visual weight as the amount.

Scope is deliberately narrow: **Wallet to Bank only.** No other History type, route, scope, grant
or journal behaviour changed, and the `ledger.view` gate on "Open journal" is exactly as it was.

| Screen | Before | After |
| --- | --- | --- |
| Journal source row | `Linked from WALLET TO BANK <uuid> (RESERVED)` and a link called "Open unified transaction detail" | "Linked from a **Wallet to Bank** transfer `<reference>` (Reserved)" and a link called **"Back to Wallet-to-Bank transfer"**; the stored enum, code and source id move into *Technical details* |
| Detail lead | `<h3><uuid></h3>` then a grid starting with "Business transaction ID" | **Wallet to Bank** heading, then the amount block (see §9), then the status badge "Reserved" with "Funds are reserved and the bank transfer is awaiting confirmation." |
| Amount | one `Amount` cell among many | "Transfer amount" when only the principal is known, "Total debited" when the fee binding substantiates the debit, omitted entirely if no integer can be stated truthfully. **The first version of this slice got the unbound case wrong — see §9.** |
| Reference | the UUID doubled as the drawer heading | its own **Reference** block, with an explicit note when no human-readable reference was issued: the exact value stays on screen for support and for the "Exact reference" search |
| Machine values | interspersed in the main grid | behind a collapsed **Technical details** disclosure: business transaction ID, lifecycle state code, minor-unit amounts, institution, principal/party/wallet ids, provider reference and state |

Two properties are preserved on purpose:

1. **The reference is never hidden.** When `banking_outbound_operations.operation_reference` exists the
   operator sees it; when it does not, the commitment UUID is shown verbatim with a sentence saying
   it is the exact reference support and search use. A pretty label is never invented for an id.
2. **A state is not an outcome.** "Reserved" says the funds are reserved and the transfer is awaiting
   confirmation. It does not say money moved, and the drawer keeps the standing line that a recorded
   lifecycle state is not proof of external settlement.

`wallet-to-bank-presentation.ts` holds the copy, the total-debit precedence and the technical-row
labelling; `__tests__/wallet-to-bank-presentation.test.ts` pins all three. Unknown lifecycle codes
degrade to a neutral sentence rather than asserting an outcome.

## 9. Amount labelling — correction (Arena 3 follow-up)

§8 shipped with a defect that this section removes. The drawer printed **Total debited ₦2,500.00** for
a transfer whose only recorded fact was that ₦2,500.00 had been *reserved*. `totalDebitedMinor` fell
back to the principal, and its middle step — principal + recorded fee — invented a debit that no
recorded figure backed. Both told staff the customer had paid something the database never said.

**The rule now.** The headline is a debit only when the records substantiate one:

| Records | Headline | What sits under it |
| --- | --- | --- |
| `investigation.totalDebitMinor` published (the fee binding's `customer_debit_minor`) | **Total debited** | `Transfer amount ₦2,500.00 · ₦53.75 fees and tax` |
| No fee binding (`feeMinor` null, `totalDebitMinor` null) | **Transfer amount** | "No fee, tax or debit is recorded for this transfer, so the amount the customer was debited is not established. This is the transfer amount only." |
| A fee recorded, but no authoritative debit | **Transfer amount** | "A fee is recorded for this transfer, but no authoritative debit is, so the amount the customer was debited is not established. This is the transfer amount only." |

Three properties are load-bearing:

1. **A principal is not a debit.** Nothing adds a principal to a fee and calls the sum a total.
2. **Absent is not zero.** `feeMinor === null` renders "Not recorded"; `'0'` renders "0" as a recorded
   price. `walletToBankAmount` returns `{ state: 'MISSING' }` or `{ state: 'RECORDED', minor }`, so the
   distinction survives the trip from SQL to the screen instead of collapsing at the first `?? '0'`.
3. **A zero fee does not create a debit.** With `feeMinor: '0'` and no published customer debit, the
   headline is still **Transfer amount**.

**Evidence — both cases, real PostgreSQL and real Chromium.**
`test/b11-wallet-to-bank-investigation.integration.spec.ts` reads two Wallet → Bank transfers of
₦2,500.00 through the real History SQL and feeds the resulting rows to the same `walletToBankAmount`
the screen uses, then repeats it as clicks:

| Case | Records | Drawer |
| --- | --- | --- |
| No recorded debit (the state a deployed process produces) | `feeMinor` null, `totalDebitMinor` null | "Transfer amount ₦2,500.00" + the not-established note; the technical rows read "Service fee — Not recorded" and "Tax — Not recorded", and there is no customer-debit row at all |
| Authoritative debit with charges | binding: 250000 + 5000 + 375 = 255375 | "Total debited ₦2,553.75" with "Transfer amount ₦2,500.00 · ₦53.75 fees and tax"; technical rows show 5000, 375 and 255375 |

The priced binding is **fixture setup, not an operator action and not a production pricing run**: no
approved fee rule exists in this tree, so the row is inserted directly under
`banking_operation_fee_bindings`'s own CHECK constraints (arithmetic, snapshot shape, immutability,
`TEST_POLICY` provenance) and every value the browser asserts is read back through History's real
projection rather than asserted from the insert.

Both transfers stay **Reserved**. Nothing here claims a settled or provider-confirmed Wallet → Bank;
that remains §7's open item, and `BANKING_ENABLED` stays false throughout.

The journal return link, the `institution.attribution.view` withdrawal and the `transaction.view`
revocation are all still asserted in the same run — the wording change moved no access rule.

## 10. The five-product matrix caught a stale assertion (and CI found it)

The wording slice changed one product's drawer on purpose and left the other four alone. What it did
**not** do was re-run `test/transaction-history-browser-matrix.integration.spec.ts` with
`HISTORY_MATRIX_BROWSER=yes`. Without that flag the suite still exercises the HTTP contract, so the
local run looked green while its browser assertions still described the screen the slice had replaced:

```
finds, opens and reopens all five products …
locator.waitFor: Timeout 30000ms exceeded.
  - waiting for getByRole('dialog').getByRole('heading', { name: '<commitment uuid>', exact: true })
    at test/transaction-history-browser-matrix.integration.spec.ts:513
```

Both CI runs of `356f163f` failed on exactly that line — run `46896963123` (push event) and run
`46896902426` (pull_request event) for the same commit; the only difference between the two logs was
the fixture UUID. The matrix's first entry is Wallet to Bank, so the loop stopped there and no other
product was ever reached: one stale expectation masked the rest of the matrix.

**Cause: a stale expectation, not a product defect.** The drawer still shows everything the matrix
exists to check — the exact reference, the lifecycle state, the amount, the journal — in the reading
order §8 introduced. Only the selectors were describing the old `<h3><uuid></h3>`.

**Correction (`ce6383b1`).** The matrix now asserts the Wallet to Bank drawer as an operator reads it
(product name as heading, the reference in its own block, the lifecycle in words, the journal as an
action) and keeps the machine values behind *Technical details* — the code, the reference and the
service fee, which still reads "Not recorded" when no fee exists. The other four products keep the
generic drawer and their unchanged assertions. Locally the corrected matrix passes on a freshly
migrated disposable database, 18 screenshots, as does B11 (9/9, both amount cases and the journal
return link) at the same commit; CI run
[46929989160](https://github.com/shyne240/monienaija/actions/runs/46929989160) is green on all eight
jobs.

**The second red step was collateral.** `Run the credential browser acceptance` has no `if:`, so
GitHub skipped it once the matrix failed; `Attach the credential browser evidence` then ran under
`if: always()` with `if-no-files-found: error` and failed on a directory the skipped step never
created. It reported the matrix failure a second time and nothing else. The upload is now gated on
`steps.credential-browser.outcome != 'skipped'`: a skipped acceptance no longer manufactures a second
failure, while an acceptance that runs and produces no evidence still fails, which is the check worth
keeping. In the green run both artefacts exist (`transaction-history-browser-…`,
`a9-banking-credential-browser-…`), because the credential acceptance ran rather than being skipped.
