# ARENA 20 — Customer Mobile source handoff (for authorization; NOT pushed)

## 1. Exact SHAs

HANDOFF_BASE
4e30e508ce405fdf19986cebc0d8f8ba6e1f440e

HANDOFF_HEAD
6499766261bc302f20a1709278e6bb4a444bc4bd

PROPOSED_TRANSPORT_REF
branch: arena/3be49e6b-monienaija
ref:    refs/heads/arena/3be49e6b-monienaija
sha:    6499766261bc302f20a1709278e6bb4a444bc4bd
(upstream: none configured; push requires explicit authorization — nothing pushed)

HEAD_PARENT
ec68ce1f3b242ebaa9dfb8033816c14227e1aedd (previous build-readiness commit)

## 2. This task's commit (64997662)

3 files changed, 191 insertions(+), 210 deletions(-):
- apps/customer-mobile/app.config.js — explicit push modes (fail-clearly default,
  EXPO_PUSH_TEST_DISABLED=1 explicit omission), probes verified.
- docs/ANDROID-BUILD-READINESS.md — rewritten Customer-only with generated-Gradle facts.
- docs/ANDROID-DEVICE-RUNBOOK.md — rewritten Customer-only.

## 3. Full changed-file + dependency boundaries (base..HEAD)

TOTAL_CHANGED_FILES=484 across 41 commits.
By area (top): docs/arena20 225; apps/customer-mobile 91; src/notification 30;
src/migrations 12; apps/agent-mobile 11 (alternative-lineage A088 work — preserved, NOT the
Agent candidate); src/customer-beneficiary 5; src/customer-app 5; remaining src/* and test/*
files (backend + suites) balance.

DEPENDENCY BOUNDARY (package manifests changed base..HEAD):
- package.json (root): @sparticuz/chromium 153.0.0 -> ^153.0.0; added puppeteer-core ^26.1.0
  (capture harness only).
- package.json (apps/customer-mobile): added @expo/metro-runtime ~4.0.1,
  @expo/vector-icons ^14.0.4, expo-application ~6.0.2, expo-device ~7.0.0,
  expo-file-system ~18.0.12, expo-notifications ^0.29.14, expo-sharing ~13.0.1,
  react-native-web ^0.19.13.
- Matching package-lock.json files at root and apps/customer-mobile.
No other dependency manifests changed.

BACKEND BOUNDARY: src/migrations adds 12 files vs base (push stack, 1301, 1400/1401 …);
inventory at HEAD = 197 files, head 1785753602006-InstallationBindingSecret.ts. The combined
199-candidate (1302/1303) is EXCLUDED from this handoff (experiment lives only in /tmp/mig-lab).

## 4. Required backend revision for this client

BACKEND_REVISION
6499766261bc302f20a1709278e6bb4a444bc4bd
(identical backend code to ec68ce1f3b242ebaa9dfb8033816c14227e1aedd — this task's commit
touching only app.config.js + docs)
Migration inventory: 197, head 1785753602006.
Start: node scripts/arena20-boot-api.cjs; handset-reachable EXPO_PUBLIC_API_URL required at
runtime (example.invalid is a placeholder only).

## 5. Uncommitted / untracked state

- Working tree CLEAN except three never-commit debug probes: scripts/.debug-histprobe.cjs,
  scripts/.debug-support.cjs, scripts/.debug-tabprobe.cjs (excluded from any transport).
- Generated, gitignored: apps/customer-mobile/android/ and .expo/ (prebuild output).
- google-services.json absent by design and gitignored (**/google-services.json).
- Lab worktree /tmp/mig-lab (detached at ec68ce1f + candidate files): OUTSIDE this branch,
  excluded from the Customer candidate, cleanup candidate after evidence retention.

## 6. Completed checks (this task + carried)

- Combined candidate: static inventory EXIT=0; tsc build EXIT=0; ledger evidence EXIT=0
  (199 applied from empty, PG 18.4, protected posture verified, DBs dropped).
- PG suites: protected-authority-boundary 4/4 PASS; global-scope-storage 10/10 PASS;
  migration-chain 19/20 (single exact-name pin failure); containment 2/5 (3 fail-closed 503s).
- Unit: 38/41 (3 pin/seed incompatibilities recorded, none patched).
- Build: expo prebuild EXIT=0; expo config probes 3/3 as specified (fail-clearly / explicit
  omit / keep); gradle variant facts read from generated config + plugin source.
- Prior task: backend 332/332 + 3758/3758; ts:check EXIT=0; 28/28 383/383 green.

## 7. Remaining blockers (unchanged owners)

1. R1 toolchain (JDK 17 + SDK 35 + NDK 26.1.10909125) on an authorized build machine.
2. R2 handset-reachable backend URL chosen on the test network.
3. R3 Firebase registration + governed FCM credentials before any push-enabled build.
4. R4 physical device for on-device validation (not needed to compile).
5. Transport: awaiting authorization to push refs/heads/arena/3be49e6b-monienaija @ 64997662…
6. Combined-candidate owner reconciliation (11 diverged files) before any merge decision;
   PR #116 remains INCOMPLETE / FAIL-CLOSED / NOT FOR MERGE.
