# Customer App — visual handoff: page/state inventory and coverage checklist

**Evidence type:** browser only (Expo web build driven by Playwright Chromium, viewport
412x915 @2x, full-page frames). No Android evidence exists in this package — the
environment has no Android SDK/adb, so nothing device-rendered was captured or claimed.

## Exact revision

| Item | Value |
|---|---|
| Branch | `arena/3be49e6b-monienaija` (local only — never pushed, no PR, no CI runs) |
| Base | `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` |
| Verified HEAD at capture | `25f86fdda8ae6057e29f54dac2eba5183ecab13a` (format-only follow-up) |
| Application corrections | `f9265076c886ddbad94e80ee34ca74c0f1135b89` (+ `25f86fdd…` whitespace-only) |
| Backend correction | `859d9adae21261bf59731855c1a6e6e658cf8c1d` |
| Capture harness baseline | `01cb41ff3164a5342b28b8ec346eb7e246f5332d`, extended for this handoff in `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6` (harness-only: continuations, sanitized frames, new states) |
| Product source at capture | unchanged from HEAD — no product behaviour was modified for evidence |

## Isolation of the capture environment (inspected before running)

- `scripts/arena20-boot-api.cjs`: disposable socket-only PostgreSQL cluster
  (`listen_addresses=''`, TCP `reject` in `pg_hba.conf`, database `kyc_batch2_<32 hex>`),
  `NODE_ENV=test`, OIDC issuer/JWKS pointed at dead loopback (`127.0.0.1:9`), fund/rotate
  sidecar bound to `127.0.0.1:55445`, CORS allowlist limited to `localhost|127.0.0.1:8081`.
- `scripts/arena20-capture.cjs`: Expo origin and sidecar are loopback only; OTP codes are
  mirrored to a local temp file by the test notification provider; all customers are
  synthetic fixtures provisioned through the loopback sidecar. No external service is
  contacted. Three harness attempts were made; the manifest and images in this package are
  from the final clean run (fresh disposable database per run — walkthrough identifiers are
  single-claim).

## Replay notes

```bash
# 1) Metro (web bundle), from apps/customer-mobile:
env -u CI EXPO_OFFLINE=1 EXPO_PUBLIC_API_URL=http://127.0.0.1:3000 npx expo start --web --port 8081 -- --reset-cache

# 2) API with a FRESH disposable database (never reuse a live one):
node scripts/arena20-boot-api.cjs

# 3) Capture into a dedicated output directory (never the historical evidence directory):
ARENA20_CAPTURE_OUT=docs/arena20/handoff/browser LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-capture.cjs
```

Expected result: `CAPTURE_DONE shots=49 failures=0` with empty `failures` and `notes`
arrays in `manifest.json`. Gates at this revision (unchanged by the harness extension):
application — TypeScript 0 errors, 30 suites / 277 tests, prettier clean on changed files;
backend — isolated Postgres suites 2 passed / 48 tests
(`KYC_ISOLATED_CONFIRM_DISPOSABLE=yes node scripts/run-isolated-kyc-tests.js test/kyc-foundation.isolated-pg.test.ts test/kyc-registration-api.isolated-pg.test.ts`).

## Inventory (49 captured frames)

Kinds: **live** = ordinary flow on provisioned customer data through the real API;
**fixture** = exists only because of test fixtures (synthetic walkthrough customer,
zero-activity secondary account); **induced** = deliberately induced state (forced KYC
status failure, sidecar credential rotation, confirm request aborted mid-flight);
**continuation** = scrolled continuation of the frame named before the `-cont` suffix.
Frames `08` and `44` show the code-entry step with the field **empty** (placeholder only)
— a live verification code is never rendered; frames `38/39/40` show the ticket reference
masked at capture (`SUP-••••`), so the internal UUID never reaches an exported image.

| File | State | Board pairing | Kind |
|---|---|---|---|
| 01-startup.png | startup | 06 Startup (approved loader) | live |
| 02-welcome.png | welcome | 01 Welcome | live |
| 03-sign-in.png | sign-in | 01 Sign in | live |
| 04-sign-in-cont1.png | sign-in-cont1 | 01 Sign in (continued — scrolled to end) | continuation |
| 05-login-validation-error.png | login-validation-error | 01 Sign in (validation error) | live |
| 06-login-validation-error-cont1.png | login-validation-error-cont1 | 01 Sign in (validation error) (continued — scrolled to end) | continuation |
| 07-registration-phone.png | registration-phone | 01 Registration (phone) | fixture |
| 08-registration-verify-phone.png | registration-verify-phone | 01 Registration (code entry — code not entered) | fixture |
| 09-registration-details.png | registration-details | 01 Registration (details) | fixture |
| 10-registration-synthetic.png | registration-synthetic | 01 Registration (synthetic identity) | fixture |
| 11-registration-credentials.png | registration-credentials | 01 Registration (credentials) | fixture |
| 12-onboarding-only.png | onboarding-only | 01 Onboarding-only state (synthetic customer) | fixture |
| 13-onboarding-kyc-error.png | onboarding-kyc-error | 01b Onboarding-only KYC status failure (retry state) | induced |
| 14-transfer-initial.png | transfer-initial | 03 Transfer (10-digit field + recipients) | live |
| 15-transfer-match.png | transfer-match | 03 Transfer (verified match: icon, name, masked number) | live |
| 16-transfer-no-match.png | transfer-no-match | 03 Transfer (confirmed no-match) | live |
| 17-transfer-beneficiary-search.png | transfer-beneficiary-search | 03 Transfer (beneficiary search) | live |
| 18-transfer-review.png | transfer-review | 03 Transfer (fee review) | live |
| 19-transfer-review-cont1.png | transfer-review-cont1 | 03 Transfer (fee review) (continued — scrolled to end) | continuation |
| 20-transfer-unfunded-rejection.png | transfer-unfunded-rejection | 03 Transfer (unfunded — definitive rejection) | live |
| 21-transfer-receipt.png | transfer-receipt | 02 Receipt (after completed transfer) | live |
| 22-history.png | history | 02 Transaction history | live |
| 23-history-no-match.png | history-no-match | 02 History (no results) | live |
| 24-transaction-detail.png | transaction-detail | 02 Transaction details | live |
| 25-receipt.png | receipt | 02 Receipt | live |
| 26-home.png | home | 02 Home (funded balance + recent activity) | live |
| 27-history-reopened-failed-row.png | history-reopened-failed-row | 02 History (reopened — rejected row, close-up) | live |
| 28-transaction-detail-failed.png | transaction-detail-failed | 02 Transaction details (rejected) | live |
| 29-cards-empty.png | cards-empty | 02 Cards (empty) | live |
| 30-add-money.png | add-money | 04 Add money (receiving number + Copy/Share) | live |
| 31-add-money-copied.png | add-money-copied | 04 Add money (copied confirmation state) | live |
| 32-profile.png | profile | 05 Profile | live |
| 33-verification.png | verification | 04 Verify identity | live |
| 34-verification-cont1.png | verification-cont1 | 04 Verify identity (continued — scrolled to end) | continuation |
| 35-transaction-pin.png | transaction-pin | 04 Transaction PIN | live |
| 36-support.png | support | 05 Help and support | live |
| 37-report-a-problem.png | report-a-problem | 05 Report a problem | live |
| 38-support-list-with-case.png | support-list-with-case | 05 Help and support (one case listed) | live |
| 39-support-ticket-detail.png | support-ticket-detail | 05 Support ticket detail (reference masked) | live |
| 40-support-ticket-conversation.png | support-ticket-conversation | 05 Support ticket conversation (customer reply) | live |
| 41-transfer-pending-recovery.png | transfer-pending-recovery | 03 Transfer (pending recovery after interrupted confirm) | induced |
| 42-transfer-pending-status.png | transfer-pending-status | 03 Transfer (pending recovery — status check) | induced |
| 43-credential-recovery.png | credential-recovery | 01 Recovery | live |
| 44-credential-recovery-verify.png | credential-recovery-verify | 01 Recovery (code step — code not entered) | live |
| 45-credential-recovery-set-password.png | credential-recovery-set-password | 01 Recovery (choose new passcode — empty) | live |
| 46-credential-recovery-pin.png | credential-recovery-pin | 01 Recovery (transaction PIN purpose) | live |
| 47-home-secondary-empty.png | home-secondary-empty | 02 Home (secondary, no activity) | fixture |
| 48-history-empty.png | history-empty | 02 History (empty state) | fixture |
| 49-credential-rotation.png | credential-rotation | 01 Rotation (first login with temporary password) | induced |

## Coverage checklist

Registration steps (5/5): `07` phone, `08` code entry (code not entered), `09` personal
details, `10` synthetic identity + consent, `11` credentials — plus `12` onboarding-only
result state and `13` the induced KYC-status retry state.

Recovery flows: login-passcode recovery `43` phone step, `44` code step (not entered),
`45` choose-new-passcode step (empty); transaction-PIN purpose `46`; first-login rotation
`49`.

Receipts: `21` immediate transfer-completion screen, `25` reopened branded receipt.

Navigator routes (19): Splash `01` · Welcome `02` · Login `03–06` · Registration `07–11` ·
CredentialRecovery `43–45` · CredentialRotation `49` · Home `26`, `47` · Cards `29` ·
SendMoney (QuotedSendMoney) `14–21`, `41–42` · Transactions `22`, `23`, `48` ·
TransactionDetail `24`, `28` · TransactionReceipt `25` · KycStatus `33–34` ·
AddMoney `30–31` · **BankWithdrawal — blocked (see below)** · **TransferStatus — blocked** ·
Profile `32` · TransactionPin `35` · Support `36`, `38` · CreateSupportTicket `37` ·
SupportTicketDetail `39–40`.

Sheets/modals: the app source contains exactly one modal component
(`ConfirmationDialog`) and one bottom sheet (`BankTransferAddBeneficiarySheet`); both are
unreachable (below). No other sheet/modal exists.

## Blocked — reachable in code but not through any product entry point

1. **BankWithdrawalScreen ("Withdraw to Bank")** — registered in the navigator, but no
   screen, tab, link, or deep link calls `navigate('BankWithdrawal')`; verified by grep
   across the app source. No URL linking configuration exists on web either.
2. **BankTransferAddBeneficiarySheet** — rendered only inside `BankWithdrawalScreen`
   (lines 486/536); blocked by (1).
3. **TransferStatusScreen** — its only navigation source is `BankWithdrawalScreen`
   ("Track this transfer", line 407); blocked by (1).
4. **ConfirmationDialog state** — used only by the legacy `SendMoneyScreen.tsx`, which the
   navigator does not mount (route `SendMoney` mounts `QuotedSendMoneyScreen`).

These are reported as blocked, not missing: the code exists but the product provides no
reachable path, and no entry point was invented for evidence purposes.

## Not captured — honest gaps and reasons

1. Support-agent reply bubble / RESOLVED or CLOSED ticket states — require the agent
   console (outside this app); only the customer-side reply (`40`) exists.
2. Login account-state banners (locked, limited, too-many-attempts) — forced backend
   responses; not staged. The induced KYC retry state (`13`) is the representative forced
   failure captured.
3. Registration client-side validation banner — the phone step has no client-side format
   validation; staging the server-validation banner was not attempted.
4. Quote-expiry state — time-based (quote TTL); not waited out.
5. Receipt Download/Share post-action feedback — transient OS/clipboard feedback; both
   controls are visible in `25`.
6. Add-money native share sheet — OS-level UI, not app-rendered.
7. Loading/skeleton frames — transient by nature; `01` captures the approved loader.
8. Android evidence — no Android SDK/adb in this environment (see evidence-type note).

## Continuation / completeness

Bounded RN scroll views stop at the fold in a full-page frame; after every frame the
harness scrolls any bounded scroller to its end and captures `-cont<n>` when more content
exists — that produced continuation frames `04`, `06`, `19`, `34`. Every other frame was
verified complete by confirming its terminal interactive element in the OCR text (e.g.
`32` ends at "Log Out of Session", `26` at "Log out", `11` at "Save test credentials",
`37` at "Submit").

## Inspection results (per-scan, this package only)

Method: full OCR text extracted from all 49 PNGs; pattern scans over that text; md5
uniqueness; per-frame terminal-element completeness check; phone-number inventory.

- Hex UUIDs / `SUP-<uuid>` identifiers: **0 occurrences**. The ticket reference appears
  masked (`SUP-••••`) in the 3 frames that show it (`38`, `39`, `40`).
- Six-digit runs (verification codes): **0** outside known placeholders; the code-entry
  frames (`08`, `44`) show the empty field with placeholder `123456` only.
- Credentials / tokens / idempotency keys: **0** — the only match for "secret" is product
  prose ("Keep it secret — MonieNaija staff will never ask you…").
- Phone numbers: only synthetic fixture placeholders used by the harness.
- Duplicate images: **0** — all 49 md5 digests unique (the historical duplicate of the
  history frames is replaced by the rejected-row close-up `27`).
- Manifest: `failures: []`, `notes: []`, 49/49 `ok`.

This section reports only the scans above for this package. It is not a blanket
non-leak claim about any other evidence set.

## Relationship to the earlier 37-frame set

The earlier 37-frame package (Drive folder r3) is historical supporting evidence and is
**not** republished here. Reported defects of that set — a visible verification code in
its code-entry frame, an unmasked internal ticket identifier, duplicate history frames,
and fold-cut views — are addressed in this new capture as documented above. The
historical files remain untouched in the private workspace.
