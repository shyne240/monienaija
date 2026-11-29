# Arena 11A — Group 2 checkpoint (2026-11-29)

Draft PR: **#59** — <https://github.com/shyn240/monienaija/pull/59> (open, unmerged)
Base: `arena/5-main-web-integration` @ `a5a3b01a4a5861cc6bb31eaaa5af8801ff34edf6`
Current head: `arena/da503fee-monienaija` @ **`ee3e6bf5cbbb940556420b410a587bc5df38cd9d`**

- `bae7310a9f3f9e343546577e0a2c8775bcc86b0e` — last head with the full green CI matrix (real PostgreSQL too).
- `ee3e6bf5cbbb940556420b410a587bc5df38cd9d` — adds only this checkpoint document; the code tree is identical to `bae7310a` (`git diff bae7310..ee3e6bf` touches one docs file).
- `3dec3e4f588bd9acfeb41042dd174dbf6ee0e8b9` — first push; superseded (see "CI").

PR #57 and PR #58 (Arena 11B) were not touched: no commits, no merges, no comments on #58.

## Defects fixed

### 2.1 Platform Funds — a denied comparison could be rendered as the open one

Reproduced exactly as recorded in #57: comparison A (`A11-STMT-A-1129`) open, comparison B
(`A11-STMT-B-1129`) cached in the list, B's institution access revoked out of band, B clicked →
`404` from the API but the detail pane kept rendering **A**, with no denial shown.

`PlatformFundsScreen.tsx` now owns a selection sequence. A failed read renders a denial for the
comparison that was actually requested (`data-testid="platform-funds-detail-denial"`) and clears
the payload; `data-comparison-id` is only set when the payload belongs to the selected comparison.
A response whose sequence is stale (rapid clicks, a late A response after a newer B) is discarded.

### 2.2 Audit Inspection — page size not enforced; stale rows and detail after empty/failed searches

`GET /internal/audit/inspection?page=1&limit=25` returned the whole filtered set (1,081 rows, later
1,617) while `total` was correct. Cause: TypeORM `take(limit)` combined with `offset()` on a
join-less builder emits `OFFSET` and **no `LIMIT`** — verified by printing the generated SQL.

`audit.service.ts` now applies `.limit(limit)` alongside `.offset(...)` (with a projection `slice`
as a second bound); `total` still comes from the paged-independent count.

`AuditInspectionScreen.tsx` clears rows and the open detail on an empty search, shows the refusal
and no stale data on a failed search, and sequences both list and detail reads so a late response
cannot replace a newer result. New hooks: `a4-audit-results` (`data-row-count`, `data-total`),
`a4-audit-no-results`, `a4-audit-detail` (`data-event-id`).

### 2.3 Audit Events — a journal reference in Entity ID produced a 500

`GET /internal/audit?entityId=A11-CORRECTION-001` reached PostgreSQL's `uuid` cast (`22P02`) and
returned 500. `operations.controller.ts` now refuses a non-UUID `entityId` with **400**:

> entityId must be a UUID resource identifier. Journal, statement and other business references
> are not entity IDs — search them under Correlation ID.

`AuditTrailScreen.tsx` validates before sending, so staff get the message without a request.
UUID entity lookups, correlation searches and the limit-profile path still work.

## Browser evidence — real Chromium, disposable PostgreSQL, synthetic data

`scripts/a11-group2-browser-evidence.cjs` replays all three defects end to end. It reads database
credentials from `A11_DB_ADMIN_USER` / `A11_DB_ADMIN_PASSWORD` / `DB_NAME`, requires
`A11_BROWSER_CONFIRM=disposable-local-database`, and takes the out-of-band revoke helper path from
`A11_REVOKE_HELPER` (the workforce revoke route cannot carry a 96-character principal id in its
path, so the helper calls `InstitutionWorkforceScopeService.revoke()` directly).

| Run                                                     | Result                       |
| ------------------------------------------------------- | ---------------------------- |
| Before (fixes stashed, pre-fix bundle, ports 4600/4601) | **11/19 pass**, 1 server 5xx |
| After (this head, ports 4500/4501)                      | **19/19 pass**, 0 server 5xx |

After-run highlights: B denial `404` at ≈1.26 s with `data-comparison-id` absent and no A
reference in the pane; four-click rapid selection never rendered B; a late A response was released
once and did not replace the denial; inspection returned and rendered exactly 25 rows for
`limit=25` with a consistent `total`/`totalPages`; empty and failed searches left zero stale detail
controls; the newer search survived a late response; the journal reference was refused before send
with the message above; UUID and correlation searches returned 200.

## Tests

| Suite                                                            | Result                                         |
| ---------------------------------------------------------------- | ---------------------------------------------- |
| `apps/admin-web` (all)                                           | 111 suites / **1134 pass**                     |
| `a11-platform-funds-selection.test.tsx`                          | 4 pass                                         |
| `a11-audit-surfaces.test.tsx`                                    | 10 pass — 7 fail on pre-fix sources            |
| `m2-audit-redesign.test.tsx` (retrofitted to UUID fixtures)      | 11 pass                                        |
| `test/a11-audit-paging.integration.spec.ts` (real PostgreSQL)    | 4 pass — reverting `.limit()` fails all 4      |
| `test/a11-audit-entity-id.integration.spec.ts` (real PostgreSQL) | 5 pass — removing the controller check fails 1 |

`tsc --noEmit` clean in both packages; ESLint and Prettier clean on every changed file.

## CI

All eight jobs are green on `bae7310a` (the code head), including
`Backend (real PostgreSQL integration)` at 1 h 35 m: 222 `test/*.integration.spec.ts` files run with
batch size 1, so both new specs were executed, and the job passed.

Two later docs-only runs showed runner-level flakiness, with no code change between them
(`git diff bae7310..HEAD` touches one Markdown file):

- `ee3e6bf` — `Backend (isolated PostgreSQL suites)` failed. Reproduced locally as a heap OOM in
  `test/batch2c-eligibility.isolated-pg.test.ts`, which also OOMs at the base commit `a5a3b01` in a
  clean worktree. On the next run the same job passed in 2 m 23 s.
- `5dcd92d` — `Backend (real PostgreSQL integration)` failed after 2 h 11 m. The job's own
  annotation reads "The hosted runner lost communication with the server…", i.e. the runner died,
  not a suite failure. The same job passed on both earlier heads.

The first code head `3dec3e4` failed `Admin Web (types, tests, build)` for a real reason: a new
test flushed a superseded promise with a fixed 50 ms sleep, a wall-clock race under CI load. It now
awaits that promise inside `act()`; the suite passes locally 8/8 and CI passed it on the two heads
that followed.

Job logs cannot be downloaded from this sandbox (the results host is unreachable); conclusions and
the annotation above come from the Actions API.

## Scope preserved

Grants, institution scope and all 11 workforce accounts and passwords are unchanged; the
Preparer's institution assignment was restored after the denial fixture (`/tmp/grant.sh`) and the
database holds 1 ACTIVE assignment and 11 local admin credentials. All evidence data is synthetic.

## Next blocker

The browser harness needs a disposable PostgreSQL and the operator-supplied revoke helper, so it
is not a CI gate. Merging #59 is deliberately left to the reviewer.
