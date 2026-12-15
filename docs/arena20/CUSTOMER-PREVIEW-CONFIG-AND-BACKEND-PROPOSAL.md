# Customer preview: project linkage and one isolated-backend proposal

## Prepared source (no build)

- Customer application/configuration revision:
  `e7620181660aad68e1ef441d03b5d5d6da6d9c30` (Customer Git tree
  `dc0e861379d91892a3e1fd698bac6d24519880b1`). This includes preserved candidate
  `7a286d8711c02c7efa2255ff7920952027fe8b31` plus preview preparation.
- Proposed disposable backend revision:
  `7a286d8711c02c7efa2255ff7920952027fe8b31`; backend `src` Git tree
  `de74c54df34bad1b33781ae03a89b5054b1772b7`, boot harness Git blob
  `905a12e2fc194c4ffc73157b2c0cff34eea38848`. Backend code and harness are unchanged in
  the app preparation commit. The earlier candidate's source manifest remains unchanged.
- Existing EAS project: owner `monienaija`, slug `moneynaija-customer`, project ID
  `e7046129-4112-45a8-b828-b35597669927`. Existing internal `preview` APK profile is
  retained. No new project, remote linkage, account action or build was initiated.
- Preview explicitly sets `EXPO_PUSH_TEST_DISABLED=1` and
  `EXPO_PUBLIC_PUSH_DISABLED=1`. The latter prevents mounting the push lifecycle, so it
  does not request permission or register/get a native token. Default builds retain the
  original lifecycle, and existing sign-out cleanup is unchanged. This is **not** proof
  that a previously installed app has no old backend registration; use an isolated test
  environment and account.
- The profile no longer hardcodes a pretend URL. Once a real endpoint is approved and
  independently verified, supply its **HTTPS DNS origin** as `EXPO_PUBLIC_API_URL` in
  the EAS `preview` environment and ensure it is available during both config resolution
  and the build worker. Leave `EXPO_PUBLIC_API_BASE_URL` unset: it takes precedence.
  Never put credentials in `EXPO_PUBLIC_*` values; they are embedded in the client.
  The guard checks syntax when `EAS_BUILD_PROFILE=preview` and rejects conflicting,
  missing and obvious placeholder URLs, but cannot prove isolation, reachability or
  provider/financial safety. Local tooling that does not set that profile variable must
  explicitly perform the same checks. Actual EAS environment/profile resolution is
  unverified until the owner can inspect their existing project; don't build yet.
- Offline config checks passed, including a synthetic hostname (not contacted); Expo
  config resolved the recovered project identity. Focused preview-off/on bridge tests
  passed in separate Jest processes, and existing account-switch/logout tests passed
  (account-switch emitted React `act` warnings). Customer type-check and changed-file
  lint/format checks passed. No full-suite rerun, APK build or device test occurred.

## Existing endpoint assessment

No repository/deployment record demonstrates a currently functioning, phone-reachable,
providers-disabled isolated API. Historical staging names were targets, not verified
running endpoints. The recorded Arena HTTPS preview was ephemeral and an independent
client received a platform-edge 403; it is not evidence of handset access. The actual
capture backend binds app and powerful fixture sidecar to loopback and was stopped.
No endpoint was probed, hosted or exposed in this task. A temporary preview URL can
expire or change: a build with an inlined expired URL requires a rebuild; it is not a
stable, durable phone-testing endpoint.

## Proposal: owner-workstation, private HTTPS test endpoint

Subject to separate owner authorization, use the existing WSL2/Ubuntu workstation and
existing `scripts/arena20-boot-api.cjs` from the backend revision above. This is **one
session-limited test endpoint**, not production deployment or a durable shared service.
Use a clean isolated checkout/runtime with no inherited `.env`, provider credentials,
production data, or governed configurations. Preserve the harness's disposable,
marker-guarded, socket-only database and provenance checks; do not change grants or
relax authorization. Keep the fixture sidecar on loopback, never proxy or expose it;
create only synthetic test users locally through the existing fixture seam. Synthetic
notifications must remain local and private, never real SMS or identity data.

Before the handset is permitted to connect, the operator must implement and verify:

1. **Network/TLS:** An owner-controlled, phone-reachable private network and HTTPS DNS
   origin with a certificate the phone trusts. Bind the test API to loopback; expose only
   a dedicated TLS reverse proxy to the owner's phone (network ACL/VPN), not the DB,
   fixture sidecar, admin, governance, webhook or ops routes. Use no public unrestricted
   Arena preview. Verify actual DNS, TLS chain and access from the physical phone.
2. **Provider safety:** Explicitly keep `BANKING_ENABLED=false`,
   `BANK_TO_WALLET_ENABLED=false`, `BANK_TO_WALLET_PRODUCTION_ENABLED=false`,
   `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false`,
   `BANKING_DISPATCH_WORKER_ENABLED=false`, `KYC_CUSTOMER_VERIFICATION_ENABLED=false`,
   `KYC_PROVIDER_CONTRACTS_REVIEWED=false`, `KYC_PROVIDER_LIVE_CALLS_ENABLED=false`,
   `MONNIFY_VERIFICATION_ENABLED=false`, `DOJAH_VERIFICATION_ENABLED=false`,
   `PREMBLY_SANDBOX_CALLS_ENABLED=false`, `PREMBLY_PRODUCTION_RELEASE_ENABLED=false`,
   `NOTIFICATION_SMS_PROVIDER=console`, `NOTIFICATION_EMAIL_PROVIDER=none`,
   `NOTIFICATION_PUSH_PROVIDER=none`, `NOTIFICATION_WORKER_ENABLED=false`,
   `CASH_TO_CASH_EXPIRY_WORKER_ENABLED=false` and `KYC_TIER_WORKER_ENABLED=false`.
   Confirm actual effective values without printing secrets. Deny outbound network access
   for the backend/test cluster as a separate enforceable control, including to Monnify,
   Dojah, Robase and other providers; allow only the local communication required by the
   harness. Do not copy provider credentials to the environment, APK or EAS.
3. **Financial safety:** Provider switches alone do **not** disable internal ledger
   transfers. Place a default-deny, canonical-path/method allowlist before the API. For
   an initial sign-in/Home/History-only session, the candidate allowlist is exact
   `POST /api/v1/customers/sessions`, `POST /api/v1/customers/sessions/logout`, and
   `GET /api/v1/customers/me`, `/api/v1/customers/me/profile`,
   `/api/v1/customers/me/status`, `/api/v1/customers/me/limits`,
   `/api/v1/customers/me/wallets`, `/api/v1/customers/me/dashboard` and
   `/api/v1/customers/me/transactions`. All other methods/routes are denied, including
   all quotes, confirmations, transfers, withdrawals, account enquiries, KYC submission,
   provider/governance and fixture routes. Reject ambiguous encodings and method
   overrides; do not bypass app authentication. Additional UI routes stay honestly
   unavailable until individually reviewed. First test the gateway against a dummy
   upstream to prove deny-by-default, path canonicalization and zero upstream financial
   requests; do not test execution against the app. The allowlist and the app's error
   presentation have not yet been implemented or verified on a phone.
4. **Readiness before build:** Verify the actual backend effective configuration, egress
   denial, proxy negative tests and synthetic sign-in/read-only Home/History from the
   owner's phone; verify the URL and its expected lifetime, EAS project/environment,
   APK signing identity and applicable build quota. Tell the owner when all are ready;
   wait for explicit build authorization. If this API expires or its URL changes, do not
   pretend the built APK remains connected.

**Cost:** no incremental hosting fee is anticipated only if the owner already has the
workstation, private connectivity, DNS and phone-trusted TLS capability. Their actual
availability and costs are unverified; any DNS, VPN/tunnel, certificate, hosting or EAS
charges require an account-specific quote and authorization before spending. EAS free
quota is not assumed. No provider, chargeable service, network exposure, flag change,
grant, financial operation, push, production release or deployment happened here.
