# Arena 12 — retention maintenance: execution disabled, safeguard preserved

Draft PR #76 · the code under review is `66f00f84db0125c87a6fb94f5135314a01f30787`, the head that
ran green CI. Every later commit on this branch touches this document only, so the reviewed code
state is fixed; `gh pr view 76` names the exact current head.
Base: `arena/5-main-web-integration` @ `b19fd37fe325bf6bad6512bca3c5d79b69c65f3f`

Sanitized. No credentials, no hostnames beyond `127.0.0.1`, no customer data.

## 1. The core change

`POST /api/v1/internal/maintenance/execute` previously ran `DELETE FROM audit_events` behind
`reconciliation.settlement_report.review`. That capability was borrowed: the catalogue describes it
as approving settlement-report reconciliation proposals, not destroying evidence. It is withdrawn.
Execution is disabled. Preview remains, read-only, on a narrower capability.

## 2. Who can trigger deletion

| Principal | `POST …/execute` | `GET …/preview` |
| --- | --- | --- |
| FINANCE_CONTROLLER | 403 — never 201 | 403 (does not hold `diagnostics.view`) |
| SUPER_ADMIN | 403 — never 201 | 200 |
| OPERATIONS | 403 — never 201 | 200 |
| FINANCE_AUDITOR | 403 — never 201 | 200 |
| SUPPORT | 403/503 — never 201 | 403 |
| AGENT / CUSTOMER / AGGREGATOR | 403 | 403 |
| unauthenticated | 401 | 401 |

No principal receives 201. Two barriers: the route policy declares `allowedPrincipalTypes: []`
(guard denies everyone), and the controller throws 503 before touching the service.

### Negative controls

| Reverted | Outcome |
| --- | --- |
| Registry policy → borrowed capability + `diagnostics.view` | 4 route-policy assertions fail |
| Controller refusal removed, policy intact | **no principal gets 201** — policy alone blocks |
| Both barriers removed | a principal gets **201** and row counts change |

Both barriers are load-bearing; either alone suffices.

## 3. Blocked requests leave records unchanged

Row counts across `audit_events`, `outbox_events`, `idempotency_records`, `operational_metrics` are
compared before and after firing execute as FINANCE_CONTROLLER, SUPER_ADMIN, OPERATIONS, SUPPORT and
unauthenticated. They are **identical** — a refused request is not a partial run.

## 4. Preview: read-only and in-scope only

- `dryRun: true`; policies name exactly `audit`, `idempotency`, `metrics`, `outbox`.
- Deletes nothing: outbox/metrics/idempotency counts unchanged; audits never shrink.
- Exposes no out-of-scope evidence: the serialized report contains none of `ledger_journals`,
  `ledger_lines`, `inbound_funding_receipts`, `external_callback_receipts`,
  `settlement_report_imports`, `settlement_report_rows`, `cash_to_cash_funding_evidence`,
  `immutable_evidence_snapshot_attachments`; no `LEDGER_POSTED` marker; no transfer identifier.
- Counts only — never row content.

## 5. Preserved safeguards (driven through the service directly)

Execution is unreachable from HTTP, so the floor and holds are exercised where an approval would
switch them on:

- Seven-year floor (`220,752,000 s`) applied to audit and outbox; two-hour-old evidence survives.
- Two ancient transfers named by an OPEN ticket and an open dispute are held (`held: 2`), not
  candidates.
- The ancient **unencumbered** transfer is genuinely pruned — so "held" cannot mean "nothing is
  eligible".
- Held evidence persists while the complaint is open; after the ticket resolves and the dispute is
  withdrawn, release happens on the **next** run, not immediately.
- Aged `operational_metrics` and `idempotency_records` are cleaned (not evidence).

## 6. Database privilege gap — REMAINING

Probed against a **non-superuser** role granted exactly what
`infra/postgres/init/01-runtime-privileges.sh` grants (`SELECT, INSERT, UPDATE, DELETE ON ALL TABLES`,
`TRUNCATE` revoked). Each statement ran in a fresh session to avoid GUC contamination.

| Attempt | Result |
| --- | --- |
| seed a row | ALLOWED |
| `UPDATE audit_events` | BLOCKED — "Audit events are immutable outside retention maintenance" |
| plain `DELETE FROM audit_events` | BLOCKED — same trigger |
| `TRUNCATE audit_events` | BLOCKED — permission denied |
| `ALTER TABLE … DISABLE TRIGGER` | BLOCKED — must be owner of table |
| `SET LOCAL app.audit_retention_delete='on'; DELETE FROM audit_events …` | **ALLOWED**, row removed |

The trigger's only exemption is a session GUC that any SQL-capable connection can set for itself. So:

> The application cannot delete audit evidence. The database role it connects as still can.

A superuser is strictly worse: `ALTER TABLE … DISABLE TRIGGER` succeeded and toggled `tgenabled`
to `D`. Production compose separates `monienaija_admin` (migrations/backup only) from
`monienaija_runtime` (backend), but the local/disposable harness connects as a superuser, so this
document separates the two facts rather than implying the app user is safe because compose says so.

Fix options (in `docs/RETENTION-POLICY.md`): revoke `DELETE` on `audit_events` from the runtime role;
replace the GUC with a `SECURITY DEFINER` function the runtime role cannot self-issue; or
event-trigger attestation into a table the runtime role cannot write.

## 7. Tracked separately

Archive storage tier + integrity manifest · retrieval path for archived evidence (§17(d)
availability) · append-only complaint-hold release history · legal hold distinct from complaint hold ·
reconciliation of archived evidence (the floor defers `MISSING_AUDIT_EVENT` to year eight; it does
not fix it).

## 8. Checks

`npx tsc --noEmit` clean · `npm run lint` 0 errors (1 pre-existing warning in
`test/b9-custom-role.integration.spec.ts`) · `npm run format:check` clean · `npm run build` ok ·
A17 integration **17/17** · retention route-policy **8/8** · m9 + environment **18/18**.

### Full CI

**`66f00f84` (the code state under review) — all eight jobs green**, run `47391376730`:

- Classify changes — success
- Backend (lint, format, build, unit tests) — success
- Backend (isolated PostgreSQL suites) — success
- Backend (real PostgreSQL integration) — success
- Backend (container image builds) — success
- Admin Web — success
- Agent Mobile — success
- Customer Mobile — success

CI was re-run on a later, document-only commit as well: `78dfbd48` also reports **all eight jobs
green** (run `47434483128`), confirming the green result reproduces.

Every commit after that one edits this document only — no code, no test, no config. Runs on
intermediate document-only commits are regularly cancelled by the workflow's `cancel-in-progress`
concurrency or skipped by path filters, and a skipped run is not evidence of anything. So the
reviewed code state is `66f00f84`, with `78dfbd48` as the repeat confirmation; whatever the branch
head happens to be, the code under review is identical to both.

History worth keeping: the first attempt on `fe7a8e38` failed one PostgreSQL batch on an **unrelated
deadlock** — `test/v1-005-notification-delivery.integration.spec.ts`, `QueryFailedError: deadlock
detected` in its `beforeEach`, which runs `TRUNCATE <every public table> RESTART IDENTITY CASCADE`
while batches run in parallel. That file is untouched by this change, passes 23/23 locally, and the
job passed on re-run on the same SHA.

### Local note on whole-suite runs

Whole-repo `jest` in one process exhausts memory; the suites were run in the focused groups recorded
in §8 and §9, plus the full `npm run test:pg` inside CI.

---

## 9. Merge-review verification (combined tree)

Integration tip moved twice during review:

- `765f2a4ac3194d3e37b9d811cf96e8a533bf210a` → `eca8b1790a7f0368284b0cf494bd70a3ff6eca0a`
  (A16/A17 fixture funding and expiry pauses, customer-class provenance, wallet statements)
- `eca8b1790a7f0368284b0cf494bd70a3ff6eca0a` → `b19fd37fe325bf6bad6512bca3c5d79b69c65f3f`
  (55 files: commission-engine authoring, wallet-statement PDF identification, PRs #73 and #78)

The branch was **not** rebased and nothing was force-pushed; each combined tree was produced by a
real merge in a scratch worktree, and the full test set was re-run against the newer tip. The
figures below are the ones for `b19fd37f`; the earlier tip gave identical results.

- Merge base: `765f2a4`
- Conflict check (`merge-tree`): **no conflicts**, both times
- Merge result: clean automatic merges (20 files, then 14 files, changed)

### Tests on the combined tree (integration tip + PR #76)

| Suite | Result |
| --- | --- |
| `tsc --noEmit` | clean |
| `test/retention-maintenance.route-policy.spec.ts` | 8/8 |
| `test/m9.production-maturity.spec.ts` | 5/5 |
| `test/environment.spec.ts` | passed |
| `test/authorization-http-matrix.spec.ts` | passed |
| — unit subtotal | **186 passed** |
| `test/a17-retention-evidence-safeguard.integration.spec.ts` | **17/17** (disposable PostgreSQL) |

The three conditions review asked for, re-confirmed on the combined tree:

1. **Every tested role is refused execution.** FINANCE_CONTROLLER, SUPER_ADMIN, OPERATIONS,
   FINANCE_AUDITOR, SUPPORT and an unauthenticated caller all fail to reach 201 on
   `POST /internal/maintenance/execute`.
2. **Refused requests leave all four datasets unchanged.** `audit_events`, `outbox_events`,
   `idempotency_records`, `operational_metrics` have identical row counts before and after the
   refusal sweep.
3. **Authorized preview still returns counts without deleting.** `dryRun: true`, the four dataset
   names only, outbox/metrics/idempotency counts unchanged and audits never shrinking.

### Grants and production settings unchanged

`git diff 765f2a4..66f00f84` touches **no** file under `infra/`, no `docker-compose.yml`, no `*.sql`,
and no migration. The only environment change is `.env.example` raising the two evidence retention
defaults (`AUDIT_RETENTION_SECONDS`, `OUTBOX_RETENTION_SECONDS` → `220752000`), which is a schema
minimum the environment validator already enforces.

### Reviewed head vs the state CI actually tested

`git diff --name-status fe7a8e38 66f00f84` is exactly one path:
`.arena-audit/a17/EVIDENCE-execution-disabled.md` — documentation only, no code, no config, no test.
Scanned for credentials and PII: clean.

Grants are untouched too: `git diff` from the merge base to the reviewed head touches no file under
`infra/`, no compose file, no `*.sql`, and no migration. Production settings therefore stand as they
are; nothing in this PR expects them to change.

### Follow-up filed

Issue **#81** — "Revoke audit_events DELETE from the runtime database role (retention privilege gap)".
Its acceptance test requires the runtime role to fail `SET LOCAL app.audit_retention_delete='on';
DELETE FROM audit_events` while the row survives, plus a positive control that an approved mechanism
can still delete, so the fix cannot pass by making retention impossible.
