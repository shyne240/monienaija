# Arena20 — authenticated Customer App access through the safeguarded backend

## Result and scope

**Local authenticated acceptance passed; physical-phone connectivity and an APK are not ready or authorized.** This supplements the older offline safeguard handoff, whose statement that the test database has no customer is now historical. The tested source commit is `0d0f2ba6fc1e59b286ca059befcb74d6dc92bb2a`; the previous safeguard commit `e2764a7988d070610df618d319b257e7adf76f80`, recovery candidate `7a286d8711c02c7efa2255ff7920952027fe8b31`, original manifest and backend `src` tree remain preserved. No production guard or production backend module was changed.

The fixture uses the repository's existing test-evidence and governed institutional fixture helpers in a fresh, isolated, disposable cluster. Distinct test maker/checker principals establish test-only institution, policy, eligibility, enrolment and wallet attribution. They do not grant production authority. A fictional customer, test credential and one NGN wallet are created; no PIN, transfer, funding, journal or ledger line is created. The customer is fictional and confined to the test DB, but its `is_synthetic` field is false because the normal production authentication contract deliberately refuses synthetic-onboarding subjects. No authentication or financial-eligibility guard was bypassed. Test evidence is simulated and is not a real KYC result.

The ordinary customer sign-in endpoint is used; no test-login endpoint was introduced. Per-run credentials are randomly generated, stored only in a mode-0600 file inside the private instance directory and removed on clean shutdown. They and access tokens must not be logged, shared or used for any real account. Provider credentials and the repository's `.env` are not inherited. Sending through the phone-mode notification provider and `LedgerService.postJournal` is rejected. The fixture checks that neither was attempted, the balance is zero, and journal/line counts are zero; normal shutdown checks these counts and rejected-operation counters again. The gateway remains the enforcement point for requests.

## Actual gateway outcomes

The real backend, with the fixture above, returned these results through the default-deny Unix-socket gateway:

| Request | Result |
| --- | --- |
| POST `/api/v1/customers/sessions` | 200, normal sign-in and session issuance |
| GET `/api/v1/customers/me` | 200 |
| GET `/api/v1/customers/me/profile` | 200; fictional test profile |
| GET `/api/v1/customers/me/status` | 200 |
| GET `/api/v1/customers/me/limits` | 200 |
| GET `/api/v1/customers/me/wallets` | 200; one NGN wallet, zero minor units |
| GET `/api/v1/customers/me/dashboard` | 200; zero balance |
| GET `/api/v1/customers/me/transactions?page=1&limit=10` | 200; empty activity |
| GET same transactions route with a reviewed search query | 200 |
| POST `/api/v1/customers/sessions/logout` | 200; subsequent `me` with that session returned 401 |
| GET `/api/v1/customers/me/kyc` | 503, denied by gateway; the app says verification status is unavailable |

Other allowed transaction query keys are `page`, `limit`, `type`, `q`, `amount`, `status`, `from` and `to`; duplicates, invalid encodings and unknown keys are denied. The gateway rejects all unlisted methods, routes and queries. In the real-backend test, a transfer, bank transfer, account enquiry, push-token registration, KYC verification, registration OTP, notification sending, activation, internal institution route and wallet creation received 503 at the gateway. Profile PATCH/PUT, alternate encoded/double-slash/trailing-slash paths, a method-override header and duplicate query keys were also refused. Dummy-upstream tests independently check that blocked operations do not reach the upstream and rejection text does not echo the supplied secret marker. An unauthenticated `me` read returned 401.

## Actual Customer App browser acceptance

An existing local Chromium and the actual Expo Customer App web runtime were used; no install, bundle export, screenshot or navigation capture was performed. Metro ran in its own loopback-only network namespace and was reached through a private Unix socket. A temporary same-origin proxy bound only to host loopback forwarded app requests to the safeguarded gateway; it was not a phone endpoint. Browser requests to other origins were blocked.

Using the ordinary app sign-in form, the fictional customer reached Home. The actual browser observed sign-in 200, dashboard 200, NGN zero balance and “No transactions yet”; History showed the empty state through transactions 200; Profile displayed the fictional name through `me`, profile and limits 200. The app's extra KYC projection returned gateway 503 and remained unavailable. These observations are web-runtime evidence, not native Android or physical-phone evidence. No transfer, provider, message or financial execution action was invoked.

## Safety and cleanup evidence

- Four scoped gateway/backend tests passed, followed by one actual-app browser test. Preview config checks, Customer App TypeScript, changed-file ESLint and formatting checks passed.
- The launcher emitted only fixed safety/cleanup markers and permitted diagnostic categories, not credentials, session identifiers, access tokens or backend request/response content. Tests checked the synthetic inherited-credential marker and generated fixture/session values were absent from diagnostics.
- A separate Python socket test without the Node egress guard returned `ENETUNREACH` for TCP to the documentation-only address `192.0.2.1` within a loopback-only Linux network namespace. Effective capabilities were dropped and no-new-privileges set. This establishes the tested kernel IPv4 route restriction; it is not proof against every possible exfiltration path. Node guarding is additional defense, not OS enforcement; the shared filesystem and local Unix IPC remain outside network-namespace isolation.
- Each acceptance run sent SIGTERM to its exact printed launcher PID, checked the shutdown safety marker, and verified its private directory was removed. The existing shared PostgreSQL service was not stopped or modified. SIGKILL, host crash and all possible failure modes are not proven clean; never delete unknown resources.
- No provider call, notification dispatch, financial execution, paid usage, public service, APK build, installation, push or production deployment was performed.

## Simplest candidate phone connection: existing private Wi-Fi/LAN

If the owner already has a private LAN shared by the workstation and phone, use that existing network rather than assuming a VPN is required. The concrete design is a workstation HTTPS reverse proxy listening only on its private LAN interface and forwarding only to the launcher's mode-0600 gateway Unix socket. The owner-controlled firewall must deny public/WAN access, and proxy logs must exclude request bodies, credentials and authorization headers. DNS on the phone must resolve the chosen existing DNS name to that private LAN address, and the phone/app must trust the certificate for that name. The current preview configuration requires an HTTPS DNS origin; a raw IP, localhost, HTTP or an untrusted certificate is not a valid substitute. Backend namespace loopback and the original fixture sidecar must never be exposed directly.

**This is a conditional design, not an existing verified connection or a deployed proxy.** The owner may already have a suitable LAN, DNS, certificate and proxy; none has been established here and no new infrastructure is assumed. If they already exist and have spare capacity, incremental service cost may be zero; otherwise DNS, certificate, proxy, network or usage costs are unknown and require prior authorization. Even with all prerequisites present, proxy configuration, LAN isolation, DNS, Android TLS trust and non-public reachability must be verified before use. Do not expose the service yet.

**Exact owner action now:** confirm whether the phone and Linux/WSL2 workstation can share an existing private LAN and whether a DNS name resolving privately on that phone, a matching Android-trusted certificate, and an owner-controlled reverse proxy already exist. Do not send passwords, private keys or credentials. If any are missing, identify which capability is missing; do not buy, install or configure anything without separate approval. WSL2 networking may require additional owner-side routing/firewall work; none is assumed.

## Reproduction and remaining limits

With already installed dependencies and Linux namespace prerequisites from the earlier handoff, run the scoped local tests from the repository root:

```text
node --test scripts/arena20-phone-gateway.test.cjs scripts/arena20-phone-offline.test.cjs
node --test scripts/arena20-phone-browser.test.cjs
node scripts/arena20-preview-config.check.cjs
```

The browser test additionally requires the already-present local Chromium runtime, its shared libraries, Playwright and Expo/Metro. It refuses to install them. It starts only temporary local resources and cleans them after the test. The source manifest separately lists the complete tracked snapshot of the tested source commit; ignored and untracked files are excluded.

Phone LAN/DNS/TLS/proxy configuration, account/project access, Expo preview environment resolution, native behavior and device testing remain unverified. Review any additional app route before allowing it. Notify the owner when genuinely ready, and obtain separate authorization before any endpoint exposure or APK build.
