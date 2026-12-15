# Customer App — navigation recovery and APK preparation

## Navigation recovery

Starting revision: `0b272dfac5bc11fa5e2bfef193148ead27aea641`. The original
`evidence/round4/manifest.json` and its recorded `BANK-GATING` failure are preserved
byte-for-byte. A separate, appended result is in
`evidence/round4/navigation-recovery/manifest.json`; its timestamp is the capture
machine's clock (the environment clock should not be treated as independently verified).

Only `BANK-GATING` was run, against the actual Expo web app and a new disposable
backend/database, with a single synthetic provisioned customer. In the fresh browser
context the harness signed in, navigated to To Banks, entered an incomplete account
number and captured the gating screen, then used the corrected in-app back path and
asserted the Home marker before capturing Home. Result: **2/2 images, no failures**;
`bankIncompleteNoLookupCard=true`, `bankGatingReturnedHome=true`, and observed quote,
account-enquiry, withdrawal and transfer-confirm request counters were all zero. No
sidecar funding, provider submission, eligibility-fixture SQL or financial write was
performed. The original failure is not retroactively erased. The screenshot OCR scan
found no UUID or secret-like marker; values are synthetic. Both servers were stopped.

## Source and existing build setup

- This is the same Customer app, `apps/customer-mobile` (`moneynaija-customer`, Android
  package `ng.monienaija.customer`), not a replacement app. The repository already has
  an EAS `preview` profile for an internal APK and an explicit push-disabled test
  prebuild (`EXPO_PUSH_TEST_DISABLED=1`); the prior local release/Gradle test-build
  approach is documented in `ARENA20-MUSE-BUILD-HANDOFF.md`.
- Verified ancestry includes bank execution `bbd311f2`, identity-state tests `12ef6072`,
  identity/saving `55b1ac19`, and Round 4 N14 fix `0b272dfa`; the N14 source guard and
  absence assertions are present. The source differs from the earlier `a6b77cef` build
  candidate: an APK built from that older revision would miss subsequent Customer work.
- Offline Android Metro/Hermes export succeeded from the current source with push test
  mode enabled and both API URL variables unset. It is **only a JavaScript/asset bundle**,
  not an APK, not an install or phone test, and not a working backend configuration.
  The previously passing 420 Customer tests were not repeated; no Customer product
  source was changed in this task.
- `CUSTOMER-SOURCE-MANIFEST-RECOVERY.txt` in Git records the staged tracked tree for the
  resulting local commit, excluding only the manifest itself, with exact Git blob IDs and
  modes. It includes all tracked files, not untracked debugging files, generated Android,
  dependencies, credentials or build artifacts. Verify against the resulting commit as
  directed in the manifest; its own commit SHA cannot be embedded in itself.

## Exact blockers — no APK has been produced

1. **No verified phone-reachable isolated API.** The existing disposable harness binds
   the application and powerful fixture sidecar to loopback and was stopped. Arena's
   HTTPS preview proxies a listening port, but no route-restricted, authenticated,
   handset-tested isolated API endpoint has been established. The test harness also has
   fixture seams and financial-capable API routes: exposing it wholesale would not prove
   an isolated, no-financial-write, providers-disabled phone environment. A secure test
   endpoint and owner-phone reachability must be established without exposing the sidecar
   or permitting provider/financial operations. `localhost`, emulator addresses and the
   `example.invalid` EAS placeholder are not phone endpoints.
2. **Expo/EAS identity and access not established here.** The repository has no Customer
   `extra.eas.projectId` or Expo owner, and no EAS CLI or `EXPO_TOKEN` in this environment;
   no local APK was found. This does not prove the owner's Expo project does not exist.
   Outbound access here is restricted to GitHub and package registries, not Expo's service,
   so the existing project/account and any prior hosted builds cannot be inspected from
   this sandbox. The owner must provide the existing project linkage/access through an
   appropriate private channel or perform the build from their authorized account. Do not
   create a competing project or put tokens in the repository.
3. **Local Android build toolchain unavailable.** Java/JDK, Android SDK and Gradle are
   absent here; generated Gradle expects 8.10.2 and Android SDK 35/NDK 26.1.10909125.
   Required Gradle/Android artifact hosts are outside the available egress. No emulator
   is required. A suitable build machine may instead use the existing local test-build
   procedure; generated release signing was previously inspected as debug-key test-only,
   but actual output/signature has not been verified this task.
4. The checked-in `preview` profile hardcodes `example.invalid`. It must be replaced or
   overridden in the actual build configuration with the **verified isolated HTTPS API**
   before a usable APK is built; also ensure `EXPO_PUBLIC_API_BASE_URL` does not override
   it (the app gives that variable precedence). Do not embed provider credentials: Expo
   public variables are client-visible. Keep provider secrets on the backend and verify
   the backend is fail-closed/providers-disabled. Push test mode is not itself proof that
   every backend provider or financial route is disabled.

EAS quota/pricing for the owner's actual account is unknown. No cloud build, paid usage,
new signing credentials, provider call, grant, activation, deployment or store release
was initiated. Check the account's applicable usage and obtain authorization before any
paid build. Native launch, installation and device-specific states remain unverified.
