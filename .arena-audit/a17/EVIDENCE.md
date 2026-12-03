# Arena 12 — transaction evidence safeguard: verification evidence

Commit under test: `8901f005b4ae032c426a0bd71af31f3e0afbb816`
Base: `arena/5-main-web-integration` @ `765f2a4`

## Suites

| Suite | Result | Environment |
|---|---|---|
| `test/a17-retention-evidence-safeguard.integration.spec.ts` | 7/7 passed | disposable PostgreSQL 18.4, `PG_TEST_RUN_ID=a17ret` |
| `test/retention-maintenance.route-policy.spec.ts` | 5/5 passed | unit |
| `test/m9.production-maturity.spec.ts` | 5/5 passed | unit |
| `test/environment.spec.ts` | passed | unit |
| route-policy matrix (authorization-http-matrix, finance-operations, platform-funds, governed-action, customer-class) | 228 tests passed | unit |
| `test/privacy-retention.integration.spec.ts` | 40 tests passed | disposable PostgreSQL |
| `test/mission-15a-management.integration.spec.ts`, `test/a22-admin-foundation.integration.spec.ts` | 34 passed | disposable PostgreSQL |

`npx tsc --noEmit` clean; eslint clean on every touched path; prettier clean.

## Negative control (the bug is real)

The three changed source files (`maturity.controller.ts`, `maturity.module.ts`,
`route-policy-registry.ts`) were reverted to `HEAD` while keeping the new specs, and the
authorization tests were re-run:

```
✕ refuses the destructive route to SUPPORT, to a read-only auditor, and to no caller at all
  Expected: 403
  Received: 201
✕ refuses the destructive route to an authenticated workforce principal without the capability
  Expected: 403
  Received: 201
```

A SUPPORT session successfully drove the destructive route (201). Restoring the change returns
the same tests to green, so the suite fails without the fix and passes with it.

## Known unrelated failures on this branch

* `test/environment-inventory.spec.ts` — `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` is missing from
  `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md`. Reproduces with this change stashed;
  introduced by the previous Arena 12 commit (`3a957dd`), not by this one.
* `test/consolidated-matrix.spec.ts` — the recorded matrix run names commit `dd1b631` as an
  ancestor, and that object is not in this shallow checkout. Environmental.
