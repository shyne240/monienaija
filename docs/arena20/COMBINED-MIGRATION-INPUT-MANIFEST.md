# Arena 20 — Combined-Migration Input Manifest

Status: **exact input set recorded; full combined-lineage acceptance
(1301 → 1302 → 1303 → 1400 → 1401) remains OPEN** pending Arena 23's 1303
revision. Branch `arena/3be49e6b-monienaija`, verified at HEAD
`80dbff38edc1184afa8c3e44b0e22faca91f8fb8` (local only; nothing pushed);
this manifest was committed immediately after in a doc-only commit, so every
identity below also holds at the branch tip.
All identities below were machine-verified against this checkout on
2026-12-13 with `git rev-parse`, `sha256sum`, `git log` and full-ref
filename scans — none is quoted from memory.

This manifest supersedes nothing: `docs/arena20/MIGRATION-PROVENANCE.md`
remains the record of the combined-checkout execution. Where the two differ
(companion-file presence), both facts are stated in §3 with their commits.

## 1. Target chain and exact inputs

| Slot | File | Git blob (exact source) | sha256 @ HEAD | Present in this worktree? |
|---|---|---|---|---|
| 1301 | `src/migrations/1785753601301-CustomerOneToOneNotifications.ts` | `99a80b2c9e6a588927e03055faa5f2ece8410b3c` — identical at `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (owner-stated revision) and at HEAD | `6e4e38b07418535508b00f54ff5b7a8fb78ceca20ffa7c121f0ef4b6c3873fde` | **yes** |
| 1302 | `src/migrations/1785753601302-WorkforceRoleAssignmentSlotGovernance.ts` | `6af6b58471ca3ab40b1231f9238b3cad087c355e` at `origin/arena/18-workforce-role-assignment-governance` (substantive fix `45ad1af8` + format-only follow-up `5e0d056a`) | n/a (not in worktree) | **no** — Arena 18 ref only |
| 1303 | *no filename exists* | **unavailable in inspected refs; Arena 23 reports it as unpublished work** | n/a | **no** — not invented, no substitute used |
| 1400 | `src/migrations/1785753601400-BankRecipientIdentityAndSavingPreference.ts` | this branch (additive: `saved_at` + intent-gated backfill + generated `destination_bank_code` + FK/CHECK NOT VALID + unique indexes) | `3dad99c5f348b83bd446aa7922d904274dc212f28e0a27a814ef477b73370926` | **yes** |
| 1401 | `src/migrations/1785753601401-ValidateBankRecipientIdentity.ts` | this branch (preflight count/sample, then VALIDATE; down re-adds NOT VALID) | `9a9d152b3ad83f2636bbe7a0bfff83ec87b5c95592d8838d67b9dbca307deec0` | **yes** |

Companion file required by 1301:

| File | Git blob | sha256 | Notes |
|---|---|---|---|
| `src/notification/notification-defaults-v3.ts` | `fa6a3e901e7619aaa3aa4b1b14a516c56d5def3e` — identical at `aa6e7069` and at HEAD | `98d8a28f679dfd5d568f6a5e8d1ffc643206d2f6c954142ce428751d55f0d03e` | **present at HEAD** (see §3) |

## 2. 1303 — precise unavailability

- Filename scan of **all 160 refs** in this checkout (`git ls-tree -r
  --name-only` per ref): **no ref contains any `1303` migration filename.**
- `git log --all -- '*1303*'`: no match. `git log --all --grep=1303`: only
  this repository's own documentation/commit text, no migration file.
- `.git/packed-refs`: 0 matches. A prior `git fetch origin '+refs/heads/*:
  refs/remotes/origin/*'` was performed before the original scan (recorded
  in `MIGRATION-PROVENANCE.md` §1).
- **Statement of record: 1303 is unavailable in the inspected refs; Arena 23
  reports it as unpublished work.** It is *not* claimed not to exist. No
  substitute migration was created, and no other owner's lineage was altered.

## 3. Companion-file lineage delta vs `MIGRATION-PROVENANCE.md`

`MIGRATION-PROVENANCE.md` (written while the working tree was at
`8322d2a4`, uncommitted) states the companion was "not present on this
branch" and was "placed only in the isolated combined checkout". That was
true **at `8322d2a4`**. Since then, local commit
`888f6079473b8d93ec3329ab1a35c25b09c3a39f` (push-integration reconciliation,
message names "base-drift notification dependencies (1301/defaults-v3/…)")
added `src/notification/notification-defaults-v3.ts` to this branch; `git
log --follow` records exactly that single introduction. At HEAD the file's
blob is byte-identical to `aa6e7069`'s (`fa6a3e90…`), so the **input content
is unchanged** — only its presence in this branch changed. Both facts stand:
provenance doc = combined-checkout run at `8322d2a4`; this manifest = exact
HEAD state at `80dbff38`.

## 4. Combined-checkout execution record (unchanged, from provenance)

- Worktree `/tmp/arena20-migration-combined`, detached at
  `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6` (still present), inputs =
  1301 + companion from `aa6e7069`, 1302 from the Arena 18 tip, 1400/1401
  from this branch; **1303 slot deliberately empty**.
- Fresh disposable database (created and dropped for that run; loopback test
  instance only; no shared/production DB touched).
- `migration:run` exit 0; order `…1300 → 1301 → 1302 → 1400 → 1401`;
  **189 executed / 0 pending** (= 189 migration files; 0 rows matching
  `1785753601303`); timestamps189/189 distinct.
- Arena 18's branch adds exactly `{1301, 1302}` beyond this branch; no other
  ref carries `1400`/`1401` or anything between `1302` and `1400`.

## 5. This branch's migration set (context)

- 197 migration files in `src/migrations/`, head
  `1785753602006-InstallationBindingSecret.ts`; contains `1300`, `1301`,
  `1400`, `1401`, `2000`–`2006`; **no `1302`/`1303` filenames** (verified
  `find … -name '*1302*' -o -name '*1303*'` → 0).
- Chain inventory under `docs/migrations/`; identities reconciled in local
  commit `888f6079`.

## 6. What completes the combined lineage

One input only: **Arena 23's exact 1303 revision** (file + blob identity),
delivered as an additive migration. On receipt: place it in a fresh combined
checkout in slot order 1301 → 1302 → **1303** → 1400 → 1401, run against a
new disposable database, and record the same identity columns as §1. Until
then, combined-lineage acceptance stays OPEN and no substitute is permitted.
