# Arena 3 — Build-capable route finding for the published Agent APK candidate (sanitized)

Question: does a supported build-capable environment or CI route exist for compiling the already-published
Agent APK candidate (`refs/heads/handoff/agent3-test-apk` @
`9e3b6b8844039561b51b32d47763f78e43d05b52`)?

**No build was triggered, no account was created, no charge incurred, no APK was built or distributed.**

## 1. What was checked (read-only)

| Check | Result |
|---|---|
| Repository | `shyne240/monienaija`, **public**, default branch `main` |
| Workflows on default branch `main` | **`.github/workflows/ci.yml` only** |
| Workflows registered with the Actions API | `CI` (`.github/workflows/ci.yml`) and `Temporary CI failure diagnostics` (`.github/workflows/ci-failure-diagnostics.yml`, not present on `main` or any branch tip) |
| Does `ci.yml` contain any Android/JDK/Gradle/Expo/EAS build step? | **No** (`grep -ciE "android\|jdk\|java\|gradle\|maven\|expo"` = **0** on `main`) |
| Does `ci.yml` on the APK candidate ref (`9e3b6b88`) contain a build? | **No** — the Agent job is `npm ci` → `npm run ts:check` → `npm test` only |
| Any Android build job on **any** pushed branch tip? | **None** — all 144 remote branches scanned for `gradlew`, `assembleRelease`, `assembleDebug`, `setup-java`, `android-actions`, `expo prebuild`, `expo build`, `eas build`, Android/macOS/self-hosted runners: **0 hits** |
| CI runners observed | Every job uses `runs-on: ubuntu-latest` (GitHub-hosted standard runners). No self-hosted runner is referenced anywhere |
| CI actually executes on GitHub-hosted runners? | **Yes** — observed live runs executing `npm ci`, builds, PostgreSQL service containers, Docker buildx, Playwright/Chromium on `ubuntu-latest`. Two prior runs with "Customer Android build" in the commit title (runs `49310580374`, `49290093254`) were the ordinary `CI` workflow with type/test jobs only — **no build steps** |
| Runner inventory via API | `403 Resource not accessible by integration` (read-only token scope) — cannot list registered runners; nothing in the workspace references one |
| `eas.json` | `EXPO_PUBLIC_API_URL` is `https://REPLACE_WITH_*.example.invalid`; no EAS project/account binding is configured in the repo |
| This sandbox | No JDK/SDK/Gradle/adb/eas; Google/Gradle/Maven hosts unreachable (curl 000); 4 GB RAM — **not build-capable** |

## 2. What is actually available

### A. GitHub Actions on GitHub-hosted `ubuntu-latest` runners — **supported, available, not yet configured for Android**

This is the one real build-capable mechanism reachable from the repository. It is standard GitHub
Actions (no extra product, no charge for standard runners on a public repository). It would require a
**new workflow job** (or a separate workflow) committed to a branch:

1. `actions/checkout@v4` at the candidate SHA `9e3b6b8844039561b51b32d47763f78e43d05b52`
2. `actions/setup-java@v4` (Temurin **JDK 17**)
3. Android SDK 35 + Build-Tools 35.0.0 + NDK 26.1.10909125 + platform-tools setup on the runner
   (e.g. `android-actions/setup-android@v3` plus `sdkmanager`, or the preinstalled SDK on the runner
   image) and Gradle 8.10.2 via the project wrapper
4. `npm ci` in `apps/agent-mobile`
5. `EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" npx expo prebuild --platform android --clean`
6. `cd android && ./gradlew :app:assembleRelease` — release build signs with the **debug keystore**
   (test-only, per the candidate's `android/app/build.gradle` configuration)
7. `actions/upload-artifact@v4` for the APK — **only if distribution is separately authorized**

The `ci.yml` workflow already has `workflow_dispatch` and push triggers, so once such a job exists it
can be run manually or on push. **None of this exists today** — the candidate ref's own CI run
(`49289401005`) is type/test only.

**Authorization required before doing this:**
- Approval to add a build workflow commit (a new branch or the candidate ref — the candidate ref itself
  must not be changed without the same kind of explicit authorization as before).
- The real handset-reachable **HTTPS** isolated-test API URL (currently the `.example.invalid`
  placeholder; the build compiles with the placeholder but cannot authenticate).
- Explicit authorization to trigger a **remote build**.
- Separate authorization to publish an APK artifact (and awareness that on a public repo, Actions
  artifacts are downloadable by signed-in GitHub users — treat as internal test distribution only).
- Keystore handling: the debug keystore is generated/standard and the build uses it; no release keystore
  exists in the repo and none is needed for a test build.

### B. GitHub Codespaces — available, interactive, requires the user

A Codespace on `shyne240/monienaija` runs on a GitHub-hosted Ubuntu VM with network access and could
run the same `prebuild` + `gradlew` commands interactively. It requires the repository owner to open
it (this sandbox cannot), and free-tier hours apply for private use — the repository is public.

### C. EAS Build (Expo) — not configured, external account and cost

Requires an Expo account, `eas` CLI login and a project ID in `app.json`/`eas.json`; none are present.
Not recommended: adds an external account and (for build priority) possible charges.

### D. An "Arena build environment" — not found; cannot be confirmed from the repo

Nothing in the repository, its workflows, or the handoff record indicates an Arena-hosted build/CI
service. This agent sandbox is not build-capable (no toolchain, egress to Google/Gradle/Maven blocked).
If Arena offers a separate build-capable environment, it is not discoverable from the workspace — the
repository owner would need to check Arena's own environment docs/UI. No assumption is made here.

## 3. Recommendation

- **Use GitHub Actions on `ubuntu-latest`** as the build route: it is the project's existing CI substrate,
  requires no new accounts or spend for a public repository, and runs the exact commands already
  documented for the build operator.
- It requires explicit authorization + the real HTTPS test API URL; **nothing was added, committed,
  dispatched or built under this prompt**.
- The Muse APK task is stopped and was not restarted. All 32 native Android checks remain
  **NOT PERFORMED**; no APK exists.
