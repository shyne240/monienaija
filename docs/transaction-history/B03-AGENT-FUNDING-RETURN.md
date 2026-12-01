# B03 — Agent Funding return link

**Status:** implemented, validated against a real disposable PostgreSQL 18.4 cluster and real
Chromium; PR draft and unmerged.

Supersedes the "AGENT_FUNDING / AGENT_DEFUNDING are not yet mapped" statement for the Finance →
History direction in [FINANCE-DETAIL-LINK-CONTRACT.md](FINANCE-DETAIL-LINK-CONTRACT.md).

## Audit failure being fixed

An executed Agent Funding instruction posted a journal correctly, and Transaction History could
take staff from that instruction to the posted journal. There was **no way back**: the journal's
source resolution ran a UNION over the durable inbound tables and the generic source rows, and no
branch of it read `agent_funding_requests`. The audit's wording — "opens the journal, cannot return
to that exact funding instruction" — is exactly this.

Reproduced first, in `test/b03-agent-funding-history-return.integration.spec.ts`:

```
it('reproduces the audit failure: the posted journal could not return to its instruction')
```

It asserts the durable facts that make the failure real (the executed request row exists with
`journal_id` set, the journal is POSTED, the pairing is one-to-one) and records them as evidence
before the fix is asserted.

## The fix

Three parts, no new URL scheme, no reference-prefix guessing:

1. **Authoritative source type + business transaction ID.** `FinanceOperationsService.sourceFor()`
   gained one UNION branch:

   ```sql
   SELECT CASE a.direction WHEN 'DEFUND' THEN 'AGENT_DEFUNDING' ELSE 'AGENT_FUNDING' END,
          a.id::text, a.reference, a.status, 'JOURNAL_ID', a.created_at
     FROM agent_funding_requests a WHERE a.journal_id = $1
   ```

   The type is **derived from the persisted `direction`**, never hardcoded, so a defunding journal
   can never claim the funding type. The identifier is the governed funding **request UUID** —
   not the journal, not the approval, not the agent. Asserted in the integration spec:

   ```ts
   expect(journal.body.source.id).toBe(executed.requestId);
   expect(journal.body.source.id).not.toBe(executed.journalId);
   expect(journal.body.source.id).not.toBe(agentId);
   ```

   `AGENT_FUNDING` and `AGENT_DEFUNDING` are added to the `navigable` set, so the console offers a
   link instead of "unavailable".

2. **Existing History routing only.** The adapter
   (`apps/admin-web/src/screens/authenticated/transaction-history-link.ts`) maps the pair to the
   existing hash route: `#transaction-history/AGENT_FUNDING/<request uuid>` or
   `#transaction-history/AGENT_DEFUNDING/<request uuid>`. It accepts a UUID and nothing else; a
   non-UUID identifier resolves to `available: false` with a plain-language reason rather than a
   constructed URL. Types outside the mapped set still resolve to unavailable.

3. **Both reads, re-checked on every request.** History list/detail already require
   `transaction.view` plus institution scope; the journal route requires `ledger.view`. The History
   detail for `AGENT_FUNDING`/`AGENT_DEFUNDING` refuses **before any GET** when the session lacks
   either scope (`HISTORY_DETAIL_REQUIRED_SCOPES`, `missingHistoryScopes()`), naming the missing one
   — "This funding instruction needs ledger.view access to open." The ledger screen renders a
   plain-language unavailable note when the return link cannot be offered.

Nothing in funding approval, maker/checker separation or ledger posting changed.

## Validation

### Unit

| Suite                                                               | Result                                                                                               |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `test/finance-operations.service.spec.ts`                           | 31/31 pass (incl. FUND→`AGENT_FUNDING`, DEFUND→`AGENT_DEFUNDING`, unposted request → `source: null`) |
| `apps/admin-web/__tests__/finance-transaction-history-link.test.ts` | 15/15 pass                                                                                           |
| `apps/admin-web/__tests__/transaction-history-workspace.test.tsx`   | 19/19 pass                                                                                           |
| root `tsc --noEmit`, `lint`, `format:check`, `build`                | clean                                                                                                |
| admin-web `ts:check`, `build`                                       | clean                                                                                                |

### Integration — disposable PostgreSQL

`test/b03-agent-funding-history-return.integration.spec.ts`, real `AppModule`, real workforce
sessions, real governed approvals, real ledger. 7/7 pass.

| Case                                     | Assertion                                                                                                                                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entitled (`FINANCE_AUDITOR`, both reads) | History detail 200 with `journals: [<journal>]`; journal 200 with `source = AGENT_FUNDING/<request>`                                                                                                                                                      |
| `ledger.view` only (`FINANCE_PREPARER`)  | Journal 200 and its source resolves, but History detail 403 — the return link cannot be offered to this session                                                                                                                                           |
| `transaction.view` only (`OPERATIONS`)   | History detail 404, byte-identical to a random UUID's 404 — no proof that the record exists                                                                                                                                                               |
| Scope revocation (same session)          | Institution-scoped journal: 200 before, 404 after, body identical to a nonexistent journal's 404. The platform-scoped funding instruction and its return link are unaffected — institution scope was never what gated it, and the fix does not make it so |
| Rejected defunding                       | History detail is `journals: [null]`, `agent_funding_requests.journal_id IS NULL`, and zero journal rows reference it                                                                                                                                     |
| Journal with no source                   | `source: null`; a journal whose source type is outside the mapped set reports `navigable: false` while the server still resolves the source                                                                                                               |

### Browser — real Chromium, independent staff sessions

Each staff identity signs in with its own browser context and its own session. Run with
`B03_BROWSER=yes`, `LD_LIBRARY_PATH` pointing at the NSS/NSPR bundle the Chromium build needs, and a
Vite dev server on `:5173` proxying `/api/v1` to the app under test on `:3099`:

```bash
ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:3099 ADMIN_WEB_API_BASE_URL=/api/v1 \
  npm --prefix apps/admin-web run dev -- --host 0.0.0.0 --port 5173
```

Evidence in [`evidence/b03-agent-funding/`](evidence/b03-agent-funding/), with the raw run summary
in `browser-results.json`.

| #   | Check                                                                                                                                                                                             | Screenshot                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | Entitled operator filters History to its `AGENT_FUNDING` instruction; the row's own detail link is `#transaction-history/AGENT_FUNDING/<uuid>` (asserted from the DOM, then clicked)              | `1-agent-funding-list.png`                      |
| 2   | Drawer shows the reference, the request UUID, `EXECUTED` and the journal id                                                                                                                       | `2-agent-funding-detail.png`                    |
| 3   | **Open journal** lands on the ledger record; the source row reads "Linked from AGENT FUNDING `B03-FUND-…` (EXECUTED)" with **Open unified transaction detail** whose href is the same instruction | `3-agent-funding-journal.png`                   |
| 4   | Clicking that link (nothing typed) returns to the same instruction: same reference, same UUID                                                                                                     | `4-returned-to-same-instruction.png`            |
| 5   | After a full page reload the hash re-opens the same instruction — reference, amount (₦2,500.00), status and journal all still match                                                               | `5-reloaded-same-instruction.png`               |
| 6   | Missing source: the journal states no source transaction is linked and offers no link                                                                                                             | `6-missing-source-no-return-link.png`           |
| 7   | Unsupported source (`CUSTOMER_FUNDING`): journal readable, link refused in plain language, no identifier invented                                                                                 | `7-unsupported-source-plain-language.png`       |
| 8   | After the live session loses institution scope, the platform instruction still opens for its owner (scope re-read per request, not cached)                                                        | `8-after-scope-revocation-same-instruction.png` |
| 9   | `OPERATIONS` (no `ledger.view`): the drawer refuses before any detail read with "This funding instruction needs ledger.view access to open."                                                      | `9-single-entitlement-ledger-view-missing.png`  |

The drawer in check 9 shows the refusal text and no record fields: the refusal is emitted before the
detail GET, so nothing about the instruction — including whether it exists — is rendered.

## Known gaps and deliberate non-claims

- **No seeded role holds `transaction.view` with `institution.attribution.view` but without
  `ledger.view`.** The catalogue cannot produce that shape, so the "History yes, ledger no" denial is
  proven at the adapter/unit level (History refuses the detail before any GET and names the missing
  scope), not by a live staff role. The two role shapes that do exist are both exercised above.
- **Institution scope does not gate platform-scoped agent funding.** These journals have
  `institution_id IS NULL`, and `FINANCE_AUDITOR` holds `institution.attribution.view`, so revoking
  an institution assignment neither reveals nor hides them. The revocation proof above therefore
  uses a genuinely institution-scoped journal and a `ledger.view`-only principal, where the
  assignment is the sole reason the record is visible. The `AGENT_FUNDING` link is unchanged by that
  revocation, and that is the asserted, correct outcome.
- Standalone institutional float receipts (`agent_float_funding_receipts`) also map to
  `AGENT_FUNDING` in History, but their journal source keeps whatever branch the inbound-identity
  resolution produced. That rail is out of scope for B03 and was not changed.
- The browser evidence was captured on the working tree, not on a pushed commit; the base commit is
  recorded in `browser-results.json` and in the PR, and the same suites were re-run after commit.
