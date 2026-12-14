# ARENA 20 — Sandbox Acceptance Report (browser journeys against the real isolated backend)

Date: 2026-12-14 · Branch `arena/3be49e6b-monienaija` · Status: **acceptance run complete — 32/32
assertions, 12/12 screenshots, failures = []**

This report records Part 2 (complete non-provider acceptance) and Part 4 (remaining partials) of
ARENA 20. Provider-dependent contracts that cannot run without provider credentials are separated
explicitly from real-backend evidence. Nothing here was manufactured: every provider-facing
response quoted below is a verbatim HTTP response observed by the browser against the isolated
backend.

---

## 1. Stack exercised

| Component | Configuration |
|---|---|
| App under test | Customer Mobile (Expo web, `EXPO_OFFLINE=1`, `EXPO_PUBLIC_API_URL=http://127.0.0.1:3000`, `EXPO_PUSH_TEST_DISABLED=1`) |
| Backend | Real isolated backend (`scripts/arena20-boot-api.cjs`) — disposable socket-only PostgreSQL cluster, app migrations, synthetic KYC routes; **no flags enabled, no governed rows inserted** |
| Driver | Playwright (`LD_LIBRARY_PATH=/tmp/al2023/lib`), viewport 412×915, normal navigation (Home → Tabs → flows), no route interception |
| Probe | `scripts/arena20-probe-sandbox-acceptance.cjs` (response-listener capture of every `/api/v1/**` request/response) |
| Evidence | `docs/arena20/evidence/sandbox-acceptance/` — 12 PNGs + `manifest.json` (assertions, captured bodies verbatim, config facts presence-only, distinctions) |

**Configuration facts at run time (presence/names only; secret values never read):** all six
enable/governance flags `false`; `DOJAH_VERIFICATION_ENV=sandbox`; `BANKING_ENVIRONMENT=sandbox`;
`WALLET_TRANSFER_QUOTE_TTL_SECONDS` unset (server default 300 s — quote expiry was observed at the
real TTL); all Dojah/Monnify secrets and `KYC_CONSENT_NOTICE_*`/`KYC_VERIFICATION_POLICY_JSON`
empty.

## 2. Journeys exercised and what they proved

### A. KYC status — disabled by configuration, no identity collection (real HTTP)

- Real `GET /api/v1/customers/me/kyc` → 200 (projection captured verbatim in manifest).
- Real `POST /api/v1/customers/me/kyc/status` → 200 with
  `"verificationEnabled":false, "consentNotice":null` — the workflow is configuration-incomplete,
  exactly as designed.
- UI renders the disabled copy: "Identity verification is not currently enabled. No identity
  number will be collected or sent." — **no BVN/NIN selector, no identity input anywhere on the
  screen** (shots 01–02).
- The existing level-1 history entry names its provider `ISOLATED_TRUSTED_FIXTURE` — a labeled
  synthetic record from the fixture harness, never presented as provider evidence.

### B. Transfer chooser — both approved routes present (real navigation)

- "To MonieNaija" (`route-to-monienaija`) and "To Banks" (`route-to-banks`) both rendered
  (shot 03). BankWithdrawal has no entry point (approved design `19505b27`).

### C. To Banks — bank input, automatic enquiry, honest provider-unavailable (real HTTP)

Three separate **real** `POST /api/v1/customers/me/banking/account-enquiry` calls, all verbatim in
the manifest:

| # | Trigger | HTTP | Body (verbatim essentials) |
|---|---|---|---|
| 1 | account `0123456789` + fixture bank `ARENA01` | 201 | `{"bankCode":"ARENA01","accountNumber":"0123456789","outcome":"UNAVAILABLE","establishesAccountOwnership":false,"correlationId":"33b9ec5f-…-a560fa75c143"}` |
| 2 | "Try again" | 201 | second real enquiry, same honest `UNAVAILABLE` outcome |
| 3 | saved recipient tapped (after clearing the account field, per the no-re-fire rule) | 201 | third real enquiry — fresh verification, never bypassed |

Observed behavior (shots 04–07): no bank selected ⇒ no enquiry fired and `continue-to-amount`
stays disabled; after each enquiry the card shows **"We couldn't check this account"** with
"This does not mean the account doesn't exist — no recipient has been confirmed." and
`continue-to-amount` remains disabled. The fixture bank row exists only so the directory/enquiry
can be exercised at all — it cannot make an enquiry succeed (no usable provider exists).

**Review/PIN/commitment were unreachable and were never faked:** the real enquiry gate blocks
progression first; behind it, `BANKING_ENABLED=false` with zero provider credentials means the
configured execution authority would refuse at Confirm. No bank transfer result was ever
rendered; `RESERVED` was never asserted or described as a completed bank payment.

### D. Quoted transfer — failure, durable-key preservation, expiry, server-resolved recovery (real HTTP)

All responses real, captured verbatim:

1. **Real over-balance confirm** — `POST /transfer-quotes/0f88f548-…/confirm` →
   **422 `{"message":"Ledger account … does not have sufficient balance for this journal","error":"INSUFFICIENT_…"}`**
   → approved ARENA17 contract: recovery key cleared, fresh quote required, honest
   "Insufficient funds…" state (shot 08). No transfer executed.
2. **Fresh quote** — `POST /transfer-quotes` → 201, `quoteId=04cb2450-3840-40d2-b056-077629085256`,
   `expiresAt=2026-12-14T22:23:44.101Z` (server-issued, real TTL).
3. **Real wrong-PIN reject** — `POST …/confirm` → **401 `{"message":"Transaction PIN verification
   failed","error":"Unauthorized","statusCode":401}`** → no transfer created; the client's
   recovery key `p2p.confirm.29f03b85-…` was written **before** the flight and persists;
   UI locks into "cannot be retried until this transfer is confirmed" (shot 09).
4. **Full browser reload** → blocked recovery state restored from the durable key (shot 10).
5. **Navigate away and back (no reload)** → same recovery state restored (assertion).
6. **Real TTL elapse** → "Let's refresh your quote / This quote has expired" with the durable key
   **still preserved** (shot 11) — preserved until the server resolves it, never locally guessed.
7. **"Check transfer status"** → real `GET /transfer-quotes/04cb2450-…` → 200
   `{"status":"EXPIRED","sessionMatches":true, … ,"receipt":null,"confirmationOutcome":{"state":"NOT_FOUND"}}`
   → only now is the durable key removed, with the honest message
   "This quote expired without a completed transfer. Request a new quote." rendered (shot 12).
   The key was cleared **only after the server confirmed EXPIRED**.
8. **No money moved:** balance 5,000.00 → 5,000.00 across the entire probe.

### E. Defect found during acceptance and fixed (independently executable)

The first acceptance run showed the post-status message never reaching the customer in a real
browser, although the unit test for the same contract passed. Browser instrumentation traced the
exact sequence: the EXPIRED handler set the message, then the identifier-reset effect (which runs
when the recovery pending state clears, and the reopened screen has no typed identifier) wiped it
with `setError('')` before paint.

**Fix (one guarded line in `QuotedSendMoneyScreen.tsx`):** the reset effect now discards an error
only when a lookup had actually run (`lookupKey.current !== null` before reset) — i.e. only stale
lookup errors. Status-lifecycle messages (expired quote, insufficient funds, unknown confirmation
outcome) survive until acted on.

**Gates after the fix:** customer suite **41/41 suites, 419/419 tests PASS**; `tsc` 0 errors;
eslint 0 errors; acceptance probe re-run green with
`send-error evolution: ["","This quote expired without a completed transfer. Request a new quote."]`
— the message now persists in the real browser.

## 3. Separation: mocked-provider tests vs real-provider evidence

| Class | What it covers | Where |
|---|---|---|
| **Real-backend evidence (this report)** | Honest `UNAVAILABLE` enquiries, KYC disabled projection, real 422/401/200 quote lifecycle, durable-key persistence, no-money-moved | `docs/arena20/evidence/sandbox-acceptance/` (12 PNGs + manifest with verbatim bodies) |
| **Mocked-provider contracts (unit tests only)** | Enquiry RESOLVED/NOT_FOUND rendering + withdrawal initiate/503/uncertain (`bank-transfer.test.tsx` 18/18), durable recovery helpers (`bank-withdrawal-recovery.test.tsx`), KYC consent/verify panel states (`customer-kyc-verification.test.tsx` 11/11), expired-quote refresh (N18 in `quoted-send-money.test.tsx`) | `apps/customer-mobile/__tests__/` — 41/41, 419/419 green at report time |

Mocked results are never presented as real-provider responses, and no successful provider response
was manufactured anywhere in this acceptance run.

## 4. Remaining partial states (ARENA 20 crosswalk: D68 / P2 / O0 / B0 — 70 records)

| Partial | State | What is unfinished | Executable now? |
|---|---|---|---|
| **O11** — integrated provider capture | Implementation complete; integrated capture blocked | Real-provider journey evidence (enquiry RESOLVED, Dojah consent→result) requires the official sandbox inputs: owner flags, secret custody, consent/policy copy, and maker/checker governance rows. The exact inputs and the supported proposal/approval path are specified in `SANDBOX-ACTIVATION-PLAN.md`. | **No** — blocked on owner inputs; nothing executable in code. The plan is the executable next step. |
| **N11** — generic pre-login refusal re-request | DECIDED | Generic pre-login refusal is policy: no automatic re-request. Nothing is unfinished. | **No** — decision stands; no action required. |

Independently executable fixes were continued where found: the acceptance-run defect above was
diagnosed and fixed within the Customer Mobile ownership boundary without weakening any guard or
test (all assertions retained; the fix only preserves a message the tests already require).

## 5. Evidence index

- `docs/arena20/evidence/sandbox-acceptance/` — `01-home-signed-in.png`, `02-kyc-verification-disabled.png`,
  `03-transfer-chooser-two-routes.png`, `04-bank-picker-fixture-bank.png`, `05-enquiry-real-unavailable.png`,
  `06-enquiry-retry-unavailable.png`, `07-saved-recipient-fresh-enquiry-unavailable.png`,
  `08-insufficient-funds-refusal.png`, `09-durable-key-written-on-failure.png`,
  `10-durable-key-reopened-after-reload.png`, `11-durable-key-preserved-across-expiry.png`,
  `12-expiry-cleared-by-server-status.png`, `manifest.json` (32 assertions, captured bodies verbatim,
  `distinctions` block, config facts presence-only).

## 6. Boundaries honored

No flag was enabled; no governed row was inserted; no migration changed; no real provider endpoint
was contacted (outbound sandbox access is limited to the harness itself); no production credentials
or real identity records; no real-money movement (balance unchanged); no merge, deployment,
grants, real messages, or APK distribution; the published build candidate `a6b77cef…` remains
untouched and is explicitly labeled as **predating** the bank/Dojah work; secret values were never
read, printed, or copied — only names and empty/present states.
