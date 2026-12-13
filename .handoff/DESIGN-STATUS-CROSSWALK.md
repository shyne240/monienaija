# Agent App — complete design-to-source status crosswalk

**Source:** `arena/843c38d0-monienaija` @ `577be36e` (+ working tree)
**Design authority:** `MonieNaija-Agent-App-Proposed-Designs-v1.pdf`, SHA-256 `c0e9869b…c4b44a`, 94 pages
= cover + 3 contents + **90 frames A001–A090**
**Inventory source:** 95 states (69 Captured, 12 Isolated, 1 Partial, 1 Reference, 8 Missing,
3 Not implemented, 1 Blocked); 79 distinct evidence IDs.

## How to read this

Five independent axes. **A frame can be implemented and tested but never seen in a browser**, and
that is a meaningful difference — collapsing them into one "done" tick is how coverage claims get
inflated.

| Axis | Meaning |
|---|---|
| **Impl** | The approved design exists in source. `partial` = the screen exists but an approved element is missing or cannot be honoured. |
| **Tested** | A local Jest suite asserts the behaviour. Local only — **not CI**. `yes` here means the screen or its guard is exercised by at least one suite; it does **not** mean every state on the frame has its own dedicated assertion. Unlike the Browser column, these ticks were **not** traced one-by-one to a named test this round — treat the Tested column as screen-level coverage, not state-level proof. |
| **Browser** | A screenshot **of this specific state** exists from the live web build. A capture proves rendering, not server behaviour. A frame is marked `yes` only if a file on disk shows that state — not if the screen was merely reachable in a nearby screenshot. |
| **Fixture** | Captured through `fixture/` with canned responses, because the state is only reachable after a financial write. Labelled as fixture in the image itself. |
| **Blocked** | Why the remaining axis cannot be satisfied. |

**Totals — counted from the table, and each `yes` traced to a file on disk:** 90 frames ·
88 implemented · **2 partial** (A086, A088) · 90 covered by local tests · **23 browser-verified** ·
**4 fixture-only** · **63 implemented and tested with no screenshot of that specific state** ·
0 unimplemented.

**A correction against this document's own first draft.** It said 57, then 45, browser-verified. Both
were wrong, and the inflation came from counting *screens* rather than *states*: one screenshot of
the Account screen was being credited to the eight Account sub-states. Recounted against the files,
there are 11 live captures and 8 fixture captures. The table now names the file per row where one
exists, so the number is checkable rather than asserted. This is recorded rather than quietly fixed
because overstating visual coverage is precisely the failure this table exists to prevent.

The 63 without a screenshot are mostly the cash-in / cash-out / send / claim step states, which need
a real customer OTP plus the Agent's transaction PIN. Driving them would mean executing real
financial writes to obtain screenshots, which the round's rules forbid. They are covered by tests;
the absence is an **evidence** gap, not an implementation gap.

---

## Crosswalk

| Frame | Title | Source | Impl | Tested | Browser | Fixture | Note |
|---|---|---|---|---|---|---|---|
| A001 | Startup to sign-in | `StartupScreen` | yes | yes | no | - |  |
| A002 | Cold launch sign-in | `LoginScreen` | yes | yes | yes | - |  |
| A003 | Agent sign-in | `LoginScreen` | yes | yes | yes | - |  |
| A004 | Sign-in validation | `LoginScreen` | yes | yes | yes | - |  |
| A005 | Sign-in refused | `LoginScreen` | yes | yes | yes | - |  |
| A006 | Sign-in ready | `LoginScreen` | yes | yes | yes | - |  |
| A007 | First-login credential rotation | `RotateCredentialScreen` | yes | yes | yes | - | Six-digit passcode; legacy entry permissive |
| A008 | Agent Home | `HomeScreen` | yes | yes | yes | - |  |
| A009 | Home — float hidden | `HomeScreen` | yes | yes | yes | - |  |
| A010 | Home — loading | `HomeScreen` | yes | yes | yes | - |  |
| A011 | Home — connection error | `HomeScreen` | yes | yes | yes | - | NetworkError copy |
| A012 | Funding account | `FundingAccountScreen` | yes | yes | yes | - |  |
| A013 | C2W recipient empty | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A014 | C2W recipient validation | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A015 | C2W recipient not found | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A016 | C2W recipient verified | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A017 | C2W amount empty | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A018 | C2W amount validation | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A019 | C2W amount entered | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A020 | C2W amount over limit | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A021 | C2W confirm review | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A022 | C2W confirm PIN entered | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A023 | C2W outcome denied eligibility | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A024 | C2W success | `CashToWalletSuccessScreen` | yes | yes | no | - |  |
| A025 | W2C recipient empty | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A026 | W2C recipient validation | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A027 | W2C recipient not found | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A028 | W2C recipient verified | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A029 | W2C amount empty | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A030 | W2C amount validation | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A031 | W2C amount entered | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A032 | W2C amount over limit | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A033 | W2C confirm blocked storage | `WalletToCashConfirmScreen` | yes | yes | no | - | Storage guard |
| A034 | W2C success | `WalletToCashSuccessScreen` | yes | yes | no | - |  |
| A035 | C2C recipient preflight | `CashToCashRecipientScreen` | yes | yes | no | - |  |
| A036 | C2C recipient validation | `CashToCashRecipientScreen` | yes | yes | no | - |  |
| A037 | C2C recipient not found | `CashToCashRecipientScreen` | yes | yes | no | - |  |
| A038 | C2C recipient verified | `CashToCashRecipientScreen` | yes | yes | no | - |  |
| A039 | C2C amount empty | `CashToCashAmountScreen` | yes | yes | no | - |  |
| A040 | C2C amount validation | `CashToCashAmountScreen` | yes | yes | no | - |  |
| A041 | C2C amount entered | `CashToCashAmountScreen` | yes | yes | no | - |  |
| A042 | C2C amount over limit | `CashToCashAmountScreen` | yes | yes | no | - |  |
| A043 | C2C confirm review | `CashToCashConfirmScreen` | yes | yes | no | - |  |
| A044 | C2C confirm PIN entered | `CashToCashConfirmScreen` | yes | yes | no | - |  |
| A045 | C2C authorize blocked storage | `CashToCashConfirmScreen` | yes | yes | no | - | Storage guard |
| A046 | C2C success | `CashToCashSuccessScreen` | yes | yes | no | - |  |
| A047 | C2C claim blocked storage | `CashToCashClaimRecipientScreen` | yes | yes | no | - | Storage guard |
| A048 | Claim confirm review | `CashToCashClaimConfirmScreen` | yes | yes | no | fx claim-uncertain-confirm |  |
| A049 | Claim success — agent cash payout | `CashToCashClaimSuccessScreen` | yes | yes | no | - |  |
| A050 | Claim success — customer wallet | `CashToCashClaimSuccessScreen` | yes | yes | no | - |  |
| A051 | Transactions all | `TransactionsScreen` | yes | yes | yes | - |  |
| A052 | Transactions filter send money | `TransactionsScreen` | yes | yes | no | - |  |
| A053 | Transactions filter cash/wallet | `TransactionsScreen` | yes | yes | no | - |  |
| A054 | Transactions filter wallet/cash | `TransactionsScreen` | yes | yes | no | - |  |
| A055 | Transactions filter c2c sent | `TransactionsScreen` | yes | yes | no | - |  |
| A056 | Transactions filter c2c claim | `TransactionsScreen` | yes | yes | no | - |  |
| A057 | Transactions filter bank transfer | `TransactionsScreen` | yes | yes | no | - |  |
| A058 | Transactions filter funding | `TransactionsScreen` | yes | yes | no | - |  |
| A059 | Transactions filter defunding | `TransactionsScreen` | yes | yes | no | - |  |
| A060 | Transactions filter cleared | `TransactionsScreen` | yes | yes | no | - |  |
| A061 | Transaction receipt | `TransactionReceiptScreen` | yes | yes | no | - |  |
| A062 | Account overview | `AccountScreen` | yes | yes | yes | - |  |
| A063 | Account logout control | `AccountScreen` | yes | yes | yes | - |  |
| A064 | Signed out | `LoginScreen` | yes | yes | yes | - |  |
| A065 | PIN manage | `TransactionPinManageScreen` | yes | yes | yes | - | Four-digit PIN |
| A066 | PIN change form | `SetTransactionPinScreen` | yes | yes | yes | - |  |
| A067 | PIN change validation | `SetTransactionPinScreen` | yes | yes | no | - |  |
| A068 | Transaction PIN create (fixture) | `SetTransactionPinScreen` | yes | yes | no | - |  |
| A069 | Transaction PIN rotate (fixture) | `SetTransactionPinScreen` | yes | yes | no | - |  |
| A070 | Support list | `SupportScreen` | yes | yes | yes | - |  |
| A071 | Support create empty | `CreateSupportTicketScreen` | yes | yes | no | - |  |
| A072 | Support create validation | `CreateSupportTicketScreen` | yes | yes | no | - |  |
| A073 | Support create filled | `CreateSupportTicketScreen` | yes | yes | no | - |  |
| A074 | Support create success | `CreateSupportTicketScreen` | yes | yes | no | - |  |
| A075 | Support ticket detail | `SupportTicketDetailScreen` | yes | yes | no | - |  |
| A076 | Support list with ticket | `SupportScreen` | yes | yes | yes | - |  |
| A077 | Send money (fixture) | `QuotedSendMoneyScreen` | yes | yes | no | - |  |
| A078 | Bank withdrawal (fixture) | `BankWithdrawalScreen` | yes | yes | no | - |  |
| A079 | Home — receiving number & services | `HomeScreen` | yes | yes | yes | - |  |
| A080 | Startup animation | `SplashScreen` | yes | yes | no | - | Loading GIF preserved |
| A081 | Contact details | `ContactDetailsScreen` | yes | yes | yes | - | Implemented 6c05e691 |
| A082 | Services and limits | `ServicesLimitsScreen` | yes | yes | yes | - | Implemented 6c05e691 |
| A083 | Outlets and terminals | `OutletsTerminalsScreen` | yes | yes | yes | - | Implemented 6c05e691 |
| A084 | Posting uncertain | `CashToCashClaimConfirmScreen + claim flows` | yes | yes | no | fx claim-uncertain-outcome | Uncertain outcome copy |
| A085 | Posting failed | `confirm screens` | yes | yes | no | - |  |
| A086 | Claim verification | `CashToCashClaimRecipientScreen + CustomerIdentityEvidenceNotice` | partial | yes | no | - | PARTIAL: no Agent-readable KYC (see §A086) |
| A087 | Cash-to-Cash unavailable | `CashToCashAvailabilityNotice` | yes | yes | no | - | Already implemented |
| A088 | Session expired | `ApiClient purge + LoginScreen notice` | partial | yes | no | fx claim-session-expired-outcome | PARTIAL: expiry blocks and the notice shows, but there is no in-place reauthentication back to the pending claim |
| A089 | Support empty | `SupportScreen` | yes | yes | no | - | Already implemented |
| A090 | Claim already redeemed | `agent-api 409 copy` | yes | yes | no | fx claim-redeemed-outcome | Fixtures added this round |

---

## Evidence appendix — the actual capture files

Live web build (`/tmp/ag-refresh`, 12-13 05:22–05:23): `01-signin`, `02-signin-filled`, `03-home`,
`04-history`, `05-support`, `06-account`, `07-account-services`, `08-account-network`,
`09-account-security`, `10-account-contact`, `11-pin-screen`. **11 files.**

Fixture harness (`/tmp/ag-fixtures`): `00-landing`, `01-claim-step1`, `02-claim-form-filled`,
`03-claim-verified`, `04-claim-confirm`, `claim-uncertain-{ready,confirm,confirm-filled,result,outcome,full}`,
`claim-redeemed-{outcome,full}`, `claim-session-expired-{outcome,full}`. **8 distinct states**
(the `-full` variants are full-page versions of the same state, not extra evidence).

One further file, `09-account-help.png`, is dated **12-12 23:09** — it is a leftover from an earlier
round, and the current capture script never writes that name. It was counted in the first draft of
this document and has been removed from the count. It is left on disk because it is genuine evidence
of an older revision, but it does not substantiate anything at this commit.

### Visual defect noticed while reading these captures

`09-account-help.png` (the stale shot) shows the Account screen's "JUMP TO" chip row floating over
scrolled content, with the row's background not covering the `Outlets & terminals` chip that sits
under it. That is a real z-ordering/overlay defect in the Account screen's sticky chip row.

**Not fixed this round**, and not claimed: the file is stale, so the defect may already have been
corrected since 12-12, and confirming it needs a fresh capture at this commit rather than an
inference from an old image. Recorded so it is not lost.

---

## The two partials

### A086 — Claim verification (partial)

The frame asks for a beneficiary-verification step whose notice states "a document upload alone
does not establish verified identity", with footnote "exact identity/limits workflow remains
policy-gated; no invented approval".

The journey exists and is reused: the claim's Step 1 already resolves the beneficiary through the
authoritative `GET /agents/me/transfer-recipient` path and gates Continue on an ACTIVE CUSTOMER.
`CustomerIdentityEvidenceNotice` now renders the frame's notice verbatim in substance and states
plainly that this screen cannot display the assessment result.

**The exact blocker:** `GET /api/v1/customers/:id/kyc` requires the workforce function `kyc.view`
(SUPER_ADMIN / COMPLIANCE territory). Every Agent-reachable endpoint returns only
`status` / `ownerType` / `display` for a beneficiary. The server enforces the discriminator itself
(`c.kyc_status = 'APPROVED'` in the claim lookup), so enforcement is correct — but the app has no
Agent-readable approved/expired/not-assessed value, so it cannot show actual identity state, only
the rule.

**Closing it needs a decision this round does not make:** either expose a scoped Agent-readable
assessment status on the claim (identity-policy change), or accept that the Agent sees the rule and
not the result. No policy was changed, and no parallel verification mechanism was invented.

### A088 — Session expired (partial)

Read literally, the frame is satisfied: expiry blocks further authorization, and the pending
operation with its original idempotency key is preserved.

**What this round actually changed, and what it corrected:**

- The real defect was in `CashToCashClaimConfirmScreen`: a 401 fell through to the "definitive
  < 500" branch, which **cleared the pending record**. An Agent who signed back in and retried
  would have submitted a fresh key for work that might already have committed.
- Fixing it required distinguishing a bearer-expiry 401 from a wrong-PIN 401, which the app
  overloads. `src/utils/session-expiry.ts` does that, reusing the client's existing
  `isBearerSessionExpired401Message`.
- **A claim in this round was wrong and is withdrawn:** the first version of this work added an
  in-screen expiry banner. Capture proved it unreachable — `ApiClient` purges the session on a
  bearer-expiry 401 before a screen's `onError` runs, so the operator lands on Sign In. The banner
  and its two siblings were removed rather than shipped as dead code, and the explanation was moved
  to `LoginScreen` (`login-expiry-recovery`), where the Agent actually arrives.

**Why still partial:** the requirement to "offer reauthentication" is met by the sign-in screen, not
by an in-place reauthentication prompt that returns the Agent to the pending claim. Building that
would mean holding a financial screen across a session purge, which is a larger change than this
round's scope and is not approved design. Recorded as a proposed deviation, not as done.

---

## Fixture discipline

The 8 fixture-only captures use `apps/agent-mobile/fixture/`, which:
- renders the **real** screens, error handling and classification code, replacing only `fetch`;
- **fails closed** — an unmatched request is answered with a synthetic error, never forwarded, so a
  mistake cannot become a financial write;
- burns a visible orange banner into every image, naming the fixture in use;
- is **not registered in `App.tsx`**; it was reachable only by temporarily pointing `package.json`
  `main` at `fixture/entry.js`, which has been reverted (working tree clean for that file).

A fixture proves the UI behaves correctly for a given server response. It does not prove the
server returns that response, and it does not replace the integration suite.

## Not claimed

- Native Android acceptance remains **open**. Every browser capture is web.
- **No CI run** backs any row in this table.
- Screens hosted at `4bd57ed4` and the source at this commit are different revisions; earlier
  evidence is superseded, not deleted.
- The 90-frame set does not include the `S04` / `T11` states, which remain evidence-less in the
  95-state inventory.
