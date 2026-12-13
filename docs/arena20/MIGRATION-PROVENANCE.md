# Arena 20 — Migration Provenance (Bank Identity & Saving v2)

Status: **Combined-lineage acceptance OPEN.** Scope: additive migrations
`1785753601400` / `1785753601401` on branch `arena/3be49e6b-monienaija`
(base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`, working tree at `8322d2a4`,
uncommitted; nothing pushed).

## 1. The chain under verification

Target chain: **1301 → 1302 → 1303 → 1400 → 1401**.

| Slot | Status | Exact source used / observed |
|---|---|---|
| `1785753601301-CustomerOneToOneNotifications.ts` | Verified in combined checkout | Commit `aa6e7069` (owner-stated revision — confirmed present). Blob `99a80b2c9e6a588927e03055faa5f2ece8410b3c`. |
| `1785753601302-WorkforceRoleAssignmentSlotGovernance.ts` | Verified in combined checkout | Arena 18 branch tip `origin/arena/18-workforce-role-assignment-governance`, blob `6af6b58471ca3ab40b1231f9238b3cad087c355e` = substantive fix `45ad1af8` (blob `8721213658304020030c7fb00e7e74984b151c2b`) + CI-format-only follow-up `5e0d056a` (prettier-only diff; semantically identical). |
| `1785753601303…` | **Unavailable in the refs inspected during this verification** | Not found in any ref or history reachable from this checkout's fetched refs (`git fetch origin '+refs/heads/*:refs/remotes/origin/*'` performed first; filename scans of all refs and full history returned no match). **Arena 23 reports 1303 as unpublished work** (per owner). No substitute or invented migration was created. |
| `1785753601400-BankRecipientIdentityAndSavingPreference.ts` | This branch (working tree) | Additive: saved_at column + intent-gated backfill + generated `destination_bank_code` + FK/CHECK NOT VALID + unique indexes. |
| `1785753601401-ValidateBankRecipientIdentity.ts` | This branch (working tree) | Preflight count/sample, then VALIDATE; down re-adds NOT VALID. |

Companion file required by 1301 (not present on this branch):
`src/notification/notification-defaults-v3.ts` at `aa6e7069`, blob
`fa6a3e901e7619aaa3aa4b1b14a516c56d5def3e`. It was placed only in the isolated
combined checkout, never added to this branch.

## 2. Combined checkout (isolated, disposable)

- Worktree: `/tmp/arena20-migration-combined`, detached at `8322d2a4`, with
  1301 + companion extracted from `aa6e7069`, 1302 from the Arena 18 tip, and
  1400/1401 copied from this branch's working tree. **1303 slot deliberately
  left empty — unavailable, not invented.**
- Fresh disposable database, created and dropped for this run; loopback test
  instance only. No shared or production database was touched.
- `migration:show` before: 189 pending. `migration:run`: exit 0 — 1301, 1302,
  1400, 1401 all executed successfully in one transaction (1401's VALIDATE ran
  after 1400's NOT VALID constraints). `migration:show` after: **0 pending,
  189 executed = 189 migration files.**

## 3. Inventory assertions (post-run SQL)

- Order (timestamp ascending): `…1300 → 1301 → 1302 → 1400 → 1401` — the
  target chain holds for every slot that was available.
- Timestamps: 189 rows, 189 distinct — no collisions.
- Rows matching `1785753601303`: 0 (consistent with the file being unavailable).

## 4. Collision scan vs other pending branches

- All refs scanned for migration files in `17857536013xx`–`17857536014xx`:
  only `1301` and `1302` exist anywhere besides this branch's `1400`/`1401`.
- Arena 18's branch adds exactly `{1301, 1302}` beyond this branch's HEAD; no
  other ref carries `1400`/`1401` or any file between `1302` and `1400`.
- Full-history filename scan (all refs) for `1785753601303`: no match.

## 5. Acceptance position

- **Verified:** 1301 → 1302 → 1400 → 1401 end-to-end on a disposable database,
  with exact source identities recorded above, unique timestamps, zero pending,
  and no cross-branch collisions in the inspected refs.
- **Remains open:** full combined-lineage acceptance of
  **1301 → 1302 → 1303 → 1400 → 1401**, because 1303 was unavailable in the
  inspected refs (Arena 23: unpublished work). This acceptance cannot be
  completed until 1303's exact revision is provided; no substitute was used.
