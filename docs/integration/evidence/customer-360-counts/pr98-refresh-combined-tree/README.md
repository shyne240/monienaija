# Customer 360 refresh — PR #96 + PR #98 review tree

This is refreshed real-browser evidence from the conflict-free review composition of PR #98 head
`0b2ac29fffcd91235e7065e442034d728ccf99ce` with the then-live integration tip / PR #96 merge
`9bd9a9ea6a5cb2071c298fc62f01c1dfba8ba6c6`. The source tree was reviewed in the detached scratch
worktree; PR #98 remained draft and unmerged during verification.

## Environment and fixture boundary

- 185 migrations applied to a newly initialized embedded PostgreSQL 18.4 cluster, database
  `monienaija_c360_disposable` on its own port. This database and cluster were created solely for
  this acceptance run; the fixture seeder refused a non-disposable database name and a non-empty
  `customers` table.
- The production Admin Web bundle from the review tree was served by
  `scripts/tier1-admin-web-server.cjs`, proxying the real Nest `AppModule`. Workforce login used
  local accounts seeded through `scripts/local-dev-seed-11-roles.js`; no external provider or
  real-customer data was involved.
- The existing acceptance driver's four stable IDs/references were seeded as isolated disposable
  rows. The unnamed record has no `customer_profiles` row. The ACTIVE transaction-restricted row
  has a `CONFIGURATION_REVIEW` restriction. The two DRAFT records deliberately have no KYC evidence
  or assigned class, so their live review reports five blocking staff requirements (rather than the
  two blockers in the earlier richer-fixture baseline). The acceptance checks count attribution and
  agreement with the server's requirements array; it does not assume the old fixture's numeric
  baseline.
- Real HeadlessChrome 153 was driven by Playwright. `LD_LIBRARY_PATH=/tmp/al2023/lib` supplies the
  bundled Chromium runtime libraries in this sandbox.

## Results

`counts-browser-result.json` and `shots/01`–`05` are the refreshed four-scenario acceptance output.
All **7 checks passed**:

1. the unnamed customer is titled `Customer t3-noname-c0fde` and carries the explicit no-name note;
2. named records retain their names;
3. each displayed count says which list it measures;
4. the card's staff-blocking count matches the registration-review API's same readiness array;
5. wallet provisioning appears only under the customer's own steps;
6. the ACTIVE customer remains activated while `CONFIGURATION_REVIEW` still blocks transactions;
7. the unnamed-customer activation attempt is refused with HTTP 409 and leaves it DRAFT.

The fixture-specific draft reading is `5 blocking staff activation` and `2 of 7 staff requirements
met`; those figures are internally consistent and are not presented as the earlier 2-blocker baseline.

`counts-combined-panels-browser-result.json` plus `shots/06-combined-counts-recovery-allowance.png`
records a second real-browser pass on the ACTIVE restricted customer. **All 9 co-render assertions
passed**: corrected activation counts, the live configuration-recovery hold, the customer-allowance
read, shared daily outbound `NOT_ENFORCED`, and zero page errors. The full-page screenshot shows all
three sections on the same Customer 360 screen. In this minimal fixture the allowance read correctly
reports no active product rule; the assigned allowance and committed/reserved usage are proved
separately in the refreshed Arena 14 allowance evidence.

## Related allowance proof

See [`audit-artifacts/arena14-customer-allowance/pr98-refresh-combined-tree/`](../../../../../audit-artifacts/arena14-customer-allowance/pr98-refresh-combined-tree/)
for the refreshed assigned-rule usage, Lagos reset, redacted institution-scoped 404, and
`NOT_ENFORCED` acceptance result and screenshots.
