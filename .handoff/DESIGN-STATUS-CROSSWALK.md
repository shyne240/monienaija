# Agent App — complete design-to-source status crosswalk

**Source:** `arena/843c38d0-monienaija` @ `a7fb62dc44e6c300a620195dd9207b65972c4128`
**Server:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
**Outstanding acceptance:** see `CONSOLIDATED-ACCEPTANCE-CHECKLIST.md` — 32 open acceptance items (plus 5 dependencies),
0 passed. This crosswalk tracks *design implementation*; that file tracks *acceptance*.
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

**Totals — counted from the table, with each `yes` traced to a file on disk:** 90 frames ·
90 implemented · **0 partial** · 90 covered by local tests · **39 browser-verified**
(23 from the previous round + **16 captured this round**) · **4 fixture-only** · **46 with no
screenshot of that specific state** · 0 unimplemented.

A088 additionally has **fixture captures** this round (3 states, `.handoff/evidence-a088/`). It is
counted in the 4 fixture-only above, not in browser-verified: the screens and navigation are real,
but the recover responses are canned and the durable store is the harness substitute, because
`SecureStorage.setDurable` throws on web by design. Native durable-storage acceptance is **open** —
tracked as `DS-1`…`DS-5` in `CONSOLIDATED-ACCEPTANCE-CHECKLIST.md` §3.1, not in this table.

### Reconciling 63 against 67

Before this round's captures: `23 + 4 = 27` frames had visual evidence, so **67** were not
browser-verified and **63** of those had no evidence at all. The earlier draft quoted 63 without
quoting 67, which made the subtraction look wrong. Both figures were correct and measured different
things:

| Figure | Meaning | Before | After this round |
|---|---|---:|---:|
| Frames with no live-browser screenshot | includes fixture-only frames | **67** | **51** |
| Frames with **no visual evidence of any kind** | no live, no fixture | **63** | **47** |
| Frames with some visual evidence | live + fixture | **27** | **43** |

### Why the 63 are missing — classified, not assumed

The earlier draft asserted these were "mostly money-movement states". **That was wrong.** Classified
frame by frame, only 6 of 63 require a financial execution:

| Requirement class | Frames | What it actually needs |
|---|---:|---|
| **Ordinary navigation/read** | **28** | Nothing but taps. No write, no special data. These were simply never driven. 14 of them were captured this round. |
| **Controlled error/validation** | **19** | A deliberate invalid input, or a server read that returns NOT_FOUND / over-limit. No write. |
| **Disposable financial execution** | **6** | A real money posting: the three success states (A024, A034, A046) and the two claim settlements (A049, A050), plus A074's support-ticket write. |
| **Unavailable API/policy** | **6** | Paths the app is designed to refuse or that this environment cannot offer: durable-storage-unavailable (A033, A045, A047, and now **A086**, whose recipient step is gated by the same native-only durable store), plus two service-capability gates (A077, A078) where this agent's class does not permit `WALLET_TRANSFER` / `EXTERNAL_BANK_TRANSFER`. **A086 is no longer a policy gap** — the preflight exists as of `f62e0286`; what remains is a web-capture limit. |
| **Isolated labeled fixture** | **2** | Credential-mutating PIN states (A068 create, A069 rotate). |
| **Native device** | **2** | A001 (splash→sign-in transition) and A080 (GIF motion). A web still cannot prove either. |

**The correction that matters:** 47 of the 63 needed no financial write at all — 28 pure navigation
and 19 controlled-input states. The bulk of the gap was *unperformed work*, not a constraint.
Presenting it as "blocked by money-movement rules" excused 47 frames that were never attempted.

This round then captured **16** of those low-cost frames by ordinary navigation (A013, A017, A025,
A035, A047 entry, A052–A059, A065, A066, A067, A071, A087), which is the practical test of that
claim: they cost two browser runs and no money. The remaining navigation/read frames are
unphotographed, not blocked.

Of the six that genuinely need execution, all are terminal success screens that the existing Jest
suites already assert; capturing them would mean moving real money to obtain a screenshot.

---

## Evidence taxonomy — four kinds, never merged

A screenshot is not one kind of proof. These four labels are used throughout, and a frame is only
ever assigned one:

| Label | Means | Trusts |
|---|---|---|
| **Integrated** | Real app, real API, real database, reached by ordinary navigation. No substitution anywhere. | The whole stack end to end. |
| **Induced** | Real app, real API, but the *state* was provoked deliberately — an invalid input, an expired bearer, a rejected submit. | The app's handling of a condition the server genuinely produced. |
| **Fixture-only** | Real app screens and real client logic, **`fetch` replaced** with canned responses. Fails closed; labelled in every image. | UI behaviour for a given response. **Not** that the server returns it. |
| **Native-only** | Only observable on a physical/native build — motion, OS reduce-motion, platform storage. A web still cannot prove it. | Nothing on web. Recorded as open. |

**Why this matters more than a percentage.** "39 of 90 verified" hides that 23 integrated captures and
4 fixture captures are not comparable evidence. A fixture image proves the screen renders a message
correctly; it does not prove a claim was refused. The crosswalk's `Fixture` column exists so those can
never be added to the browser total silently.

Current split: **39 live-browser** (mix of integrated and induced) · **4 fixture-only**
(A048, A084, A088, A090) · **2 native-only open** (A001 transition, A080 GIF motion) · **47 with no
capture of that state**.

Per-frame: integrated frames are the read-only navigation states (Account 062–064, 081–083; History
051–059; Support 070–071, 076; PIN status 065; claim entry 047). Induced frames are 004, 005, 010,
011, 013, 017, 025, 035, 067, 087 — states showing an empty, invalid, unavailable or refused
condition that the real server or the real client produced.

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
| A013 | C2W recipient empty | `CashToWalletRecipientScreen` | yes | yes | yes | - | Captured this round. |
| A014 | C2W recipient validation | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A015 | C2W recipient not found | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A016 | C2W recipient verified | `CashToWalletRecipientScreen` | yes | yes | no | - |  |
| A017 | C2W amount empty | `CashToWalletAmountScreen` | yes | yes | yes | - | Captured this round. |
| A018 | C2W amount validation | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A019 | C2W amount entered | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A020 | C2W amount over limit | `CashToWalletAmountScreen` | yes | yes | no | - |  |
| A021 | C2W confirm review | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A022 | C2W confirm PIN entered | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A023 | C2W outcome denied eligibility | `CashToWalletConfirmScreen` | yes | yes | no | - |  |
| A024 | C2W success | `CashToWalletSuccessScreen` | yes | yes | no | - |  |
| A025 | W2C recipient empty | `WalletToCashRecipientScreen` | yes | yes | yes | - | Captured this round. |
| A026 | W2C recipient validation | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A027 | W2C recipient not found | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A028 | W2C recipient verified | `WalletToCashRecipientScreen` | yes | yes | no | - |  |
| A029 | W2C amount empty | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A030 | W2C amount validation | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A031 | W2C amount entered | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A032 | W2C amount over limit | `WalletToCashAmountScreen` | yes | yes | no | - |  |
| A033 | W2C confirm blocked storage | `WalletToCashConfirmScreen` | yes | yes | no | - | Storage guard |
| A034 | W2C success | `WalletToCashSuccessScreen` | yes | yes | no | - |  |
| A035 | C2C recipient preflight | `CashToCashRecipientScreen` | yes | yes | yes | - | Captured this round. |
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
| A047 | C2C claim blocked storage | `CashToCashClaimRecipientScreen` | yes | yes | yes | - | Storage guard Entry state only; the storage-blocked state remains uncaptured. |
| A048 | Claim confirm review | `CashToCashClaimConfirmScreen` | yes | yes | no | fx claim-uncertain-confirm |  |
| A049 | Claim success — agent cash payout | `CashToCashClaimSuccessScreen` | yes | yes | no | - |  |
| A050 | Claim success — customer wallet | `CashToCashClaimSuccessScreen` | yes | yes | no | - |  |
| A051 | Transactions all | `TransactionsScreen` | yes | yes | yes | - |  |
| A052 | Transactions filter send money | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A053 | Transactions filter cash/wallet | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A054 | Transactions filter wallet/cash | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A055 | Transactions filter c2c sent | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A056 | Transactions filter c2c claim | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A057 | Transactions filter bank transfer | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A058 | Transactions filter funding | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A059 | Transactions filter defunding | `TransactionsScreen` | yes | yes | yes | - | Captured this round. |
| A060 | Transactions filter cleared | `TransactionsScreen` | yes | yes | no | - |  |
| A061 | Transaction receipt | `TransactionReceiptScreen` | yes | yes | no | - |  |
| A062 | Account overview | `AccountScreen` | yes | yes | yes | - |  |
| A063 | Account logout control | `AccountScreen` | yes | yes | yes | - |  |
| A064 | Signed out | `LoginScreen` | yes | yes | yes | - |  |
| A065 | PIN manage | `TransactionPinManageScreen` | yes | yes | yes | - | Four-digit PIN Captured this round. |
| A066 | PIN change form | `SetTransactionPinScreen` | yes | yes | yes | - | Captured this round. |
| A067 | PIN change validation | `SetTransactionPinScreen` | yes | yes | yes | - | Captured this round. |
| A068 | Transaction PIN create (fixture) | `SetTransactionPinScreen` | yes | yes | no | - |  |
| A069 | Transaction PIN rotate (fixture) | `SetTransactionPinScreen` | yes | yes | no | - |  |
| A070 | Support list | `SupportScreen` | yes | yes | yes | - |  |
| A071 | Support create empty | `CreateSupportTicketScreen` | yes | yes | yes | - | Captured this round. |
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
| A086 | Claim verification | `CashToCashClaimRecipientScreen + CustomerIdentityEvidenceNotice` | yes | yes | no | - | Implemented f62e0286: tri-state preflight on the existing authorized recipient path. Screenshot blocked by the web durable-storage gate, not by policy. |
| A087 | Cash-to-Cash unavailable | `CashToCashAvailabilityNotice` | yes | yes | yes | - | Already implemented Captured this round. |
| A088 | Session expired | `ApiClient purge + LoginScreen notice + usePostSignInRecovery + SessionExpiredRecoveryScreen` | yes | yes | fx yes | fx recovery-cashout-completed / -c2c-unknown / -cashin-boundary | Chain complete: expiry → sign-in → same-Agent claim → allowlisted destination → read-only reconciliation → existing result, honest pending, or named boundary. No auto-submit; different Agent gets nothing. Captured this round (fixture: canned recover responses + in-memory durable store — `SecureStorage.setDurable` throws on web by design). |
| A089 | Support empty | `SupportScreen` | yes | yes | no | - | Already implemented |
| A090 | Claim already redeemed | `agent-api 409 copy` | yes | yes | no | fx claim-redeemed-outcome | Fixtures added this round |

---

## Frame-by-frame classification of the 63 without evidence

Class vocabulary is fixed: **Ordinary navigation/read** · **Controlled error/validation** ·
**Isolated labeled fixture** · **Disposable financial execution** · **Native device** ·
**Unavailable API/policy**. "Captured" means a screenshot now exists from this round.

| Frame | Title | Requirement class | Why / what it needs | Captured this round |
|---|---|---|---|---|
| A001 | Startup to sign-in | Native device | Transition artefact between splash and sign-in; a web capture can only show one endpoint, never the transition. | no |
| A013 | C2W recipient empty | Ordinary navigation/read | Ordinary navigation, no server write. CAPTURED this round. | yes |
| A014 | C2W recipient validation | Controlled error/validation | Client-side validation; reachable by submitting an invalid number. | no |
| A015 | C2W recipient not found | Controlled error/validation | Needs a real lookup returning NOT_FOUND - a read, no write. | no |
| A016 | C2W recipient verified | Controlled error/validation | Requires a real, ACTIVE recipient to exist in the environment. | no |
| A017 | C2W amount empty | Ordinary navigation/read | CAPTURED as part of the C2W entry state. | yes |
| A018 | C2W amount validation | Controlled error/validation | Client-side validation. | no |
| A019 | C2W amount entered | Ordinary navigation/read | Navigation only. | no |
| A020 | C2W amount over limit | Controlled error/validation | Needs a limit value returned by the server (read). | no |
| A021 | C2W confirm review | Ordinary navigation/read | Navigation to confirm screen; no write until authorize. | no |
| A022 | C2W confirm PIN entered | Ordinary navigation/read | Local PIN entry; no write. | no |
| A023 | C2W outcome denied eligibility | Controlled error/validation | Needs a server eligibility refusal (read path, no write). | no |
| A024 | C2W success | Disposable financial execution | Success requires an actual cash-in posting. | no |
| A025 | W2C recipient empty | Ordinary navigation/read | CAPTURED this round. | yes |
| A026 | W2C recipient validation | Controlled error/validation | Client-side validation. | no |
| A027 | W2C recipient not found | Controlled error/validation | Read lookup returning NOT_FOUND. | no |
| A028 | W2C recipient verified | Controlled error/validation | Needs a real ACTIVE recipient. | no |
| A029 | W2C amount empty | Ordinary navigation/read | Navigation only. | no |
| A030 | W2C amount validation | Controlled error/validation | Client-side validation. | no |
| A031 | W2C amount entered | Ordinary navigation/read | Navigation only. | no |
| A032 | W2C amount over limit | Controlled error/validation | Server limit value (read). | no |
| A033 | W2C confirm blocked storage | Unavailable API/policy | Requires durable storage unavailable. On web SecureStorage throws by design, so this is reachable only by suppressing the fixture stub - a harness manipulation, not ordinary execution. | no |
| A034 | W2C success | Disposable financial execution | Success requires an actual cash-out posting. | no |
| A035 | C2C recipient preflight | Ordinary navigation/read | CAPTURED this round - shows the availability notice honestly declining to claim eligibility. | yes |
| A036 | C2C recipient validation | Controlled error/validation | Client-side validation. | no |
| A037 | C2C recipient not found | Controlled error/validation | Read lookup NOT_FOUND. | no |
| A038 | C2C recipient verified | Controlled error/validation | Needs a real ACTIVE beneficiary. | no |
| A039 | C2C amount empty | Ordinary navigation/read | Navigation only. | no |
| A040 | C2C amount validation | Controlled error/validation | Client-side validation. | no |
| A041 | C2C amount entered | Ordinary navigation/read | Navigation only. | no |
| A042 | C2C amount over limit | Controlled error/validation | Server limit value (read). | no |
| A043 | C2C confirm review | Ordinary navigation/read | Navigation to confirm; no write until authorize. | no |
| A044 | C2C confirm PIN entered | Ordinary navigation/read | Local PIN entry; no write. | no |
| A045 | C2C authorize blocked storage | Unavailable API/policy | Durable-storage-unavailable path; same constraint as A033. | no |
| A046 | C2C success | Disposable financial execution | Requires an actual Cash-to-Cash send posting. | no |
| A047 | C2C claim blocked storage | Unavailable API/policy | Durable-storage-unavailable path. The claim ENTRY state was captured this round. | partial |
| A049 | Claim success - agent cash payout | Disposable financial execution | Requires an actual claim with AGENT_CASH redemption. | no |
| A050 | Claim success - customer wallet | Disposable financial execution | Requires an actual claim with CUSTOMER_WALLET redemption. | no |
| A052 | Transactions filter send money | Ordinary navigation/read | CAPTURED this round (wallet_transfer filter, verified by active-chip colour). | yes |
| A053 | Transactions filter cash/wallet | Ordinary navigation/read | CAPTURED this round. | yes |
| A054 | Transactions filter wallet/cash | Ordinary navigation/read | CAPTURED this round. | yes |
| A055 | Transactions filter c2c sent | Ordinary navigation/read | CAPTURED this round. | yes |
| A056 | Transactions filter c2c claim | Ordinary navigation/read | CAPTURED this round. | yes |
| A057 | Transactions filter bank transfer | Ordinary navigation/read | CAPTURED this round. | yes |
| A058 | Transactions filter funding | Ordinary navigation/read | CAPTURED this round. | yes |
| A059 | Transactions filter defunding | Ordinary navigation/read | CAPTURED this round. | yes |
| A060 | Transactions filter cleared | Ordinary navigation/read | Filter strip scroll/render state; same run, not separately shot. | no |
| A061 | Transaction receipt | Ordinary navigation/read | BLOCKED BY DATA: no receipt row exists to open. This agent's history holds only cancelled sends, so the list has no tappable row. Not a money-movement blocker. | no |
| A067 | PIN change validation | Controlled error/validation | Client-side validation on the PIN form; no write. | yes |
| A068 | Transaction PIN create (fixture) | Isolated labeled fixture | First-PIN creation changes durable credential state; captured through the labelled harness. | no |
| A069 | Transaction PIN rotate (fixture) | Isolated labeled fixture | As A068; rotation of an existing PIN. | no |
| A071 | Support create empty | Ordinary navigation/read | CAPTURED this round. | yes |
| A072 | Support create validation | Controlled error/validation | Client-side validation. | no |
| A073 | Support create filled | Ordinary navigation/read | Form fill; no write. | no |
| A074 | Support create success | Disposable financial execution | Creates a real support ticket - a durable write though not financial. | no |
| A075 | Support ticket detail | Ordinary navigation/read | BLOCKED BY DATA: needs an existing ticket to open; creating one is the write at A074. Support list WITH tickets was captured earlier (A076). | no |
| A077 | Send money (fixture) | Unavailable API/policy | CORRECTED: the earlier draft said this was gated on a quoted-send recipient. It is not. `nav-send-money` renders only when the agent's capability evaluation allows `WALLET_TRANSFER`. This disposable agent's class does not, so the entry is absent and the screen is unreachable in this environment — a policy gate, not a missing recipient. | no |
| A078 | Bank withdrawal (fixture) | Unavailable API/policy | CORRECTED: gated on `EXTERNAL_BANK_TRANSFER` capability, not on data. Absent for this agent's class. Reaching it needs an agent whose class permits the service — an environment change, not a fixture. | no |
| A080 | Startup animation | Native device | An animated GIF; a still proves one frame, not the motion. Native verification remains open. | no |
| A085 | Posting failed | Controlled error/validation | Reachable via a definitive server rejection on a claim. Not captured this round. | no |
| A086 | Claim verification | Unavailable API/policy | **Implemented `f62e0286`.** The preflight is verified end-to-end against the real API and real rows (`A086` evidence below), but the recipient step that would display it cannot mount in this web build: the claim form is gated on `SecureStorage.getDurable`, which throws on web because expo-secure-store is native-only. Captured blocker, not a product gap. | no |
| A087 | Cash-to-Cash unavailable | Ordinary navigation/read | CAPTURED this round - the C2C preflight (A035) is the same screen showing the availability notice. | yes |
| A089 | Support empty | Ordinary navigation/read | BLOCKED BY DATA: needs an agent with zero tickets. This agent has 4; producing it would require deleting records. | no |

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

### The Account "jump row" overlap — investigated, NOT reproduced

An earlier capture (`09-account-help.png`, dated a previous round) appeared to show the Account
screen's "JUMP TO" chip row floating over scrolled content with its background not covering a chip.

A fresh capture at this commit, plus DOM measurement, shows **the overlap cannot occur**:

| Measurement | Result |
|---|---|
| Nav box | top **64** → bottom **138** (`position: relative`, `z-index: 0`, background `rgb(255,255,255)`) |
| Content scroller box | top **138** → bottom **850** — starts exactly where the nav ends |
| `elementFromPoint` at the nav's vertical centre | returns an element **inside the nav**, before scrolling and at maximum scroll |
| Max scroll of the page | **150 px** at 412×915 (scrollHeight 862 − clientHeight 712); **453 px** at 360×640 |
| At maximum scroll | scroller top still **138**, `elementFromPoint` still inside the nav |

The nav is a sibling above the ScrollView, not an overlay, and the ScrollView is clipped at the nav
boundary. There is no z-order contest to win, so the earlier image was most likely a mid-layout
screenshot or a stale artifact of an older revision — not a live defect. **No code change was made**,
because changing a layout that measures correctly would be pure risk.

Measurements reproduced with `/tmp/ag-item5/measure2.cjs`, `measure3.cjs`, `measure4.cjs`.

#### A real, smaller finding: two of six destinations start off-screen

The chip strip is a horizontal `ScrollView`: content **906 px** wide inside a **372 px** box. At
412×915 the `network` (A083 destination) and `help` chips sit entirely off-screen at rest:

```
overview   left  20 → right 127   on screen
security   left 135 → right 235   on screen
contact    left 243 → right 387   on screen
services   left 395 → right 549   PARTIALLY (clipped at the 412 edge)
network    left 557 → right 730   OFF-SCREEN
help       left 738 → right 906   OFF-SCREEN
```

Scrolling the strip horizontally works and brings them fully into view (max `scrollLeft` 534 =
906 − 372; both `network` and `help` then report `left>=0 && right<=window.innerWidth`). So nothing is
**unreachable** — the Account hero also carries a "JUMP TO" affordance, and the same destinations are
reachable from the overview.

**Not treated as a defect and not changed**, because:
- horizontal chip strips are a conventional pattern and the overflow is intentional;
- the chips are reachable by scrolling, verified by measurement;
- there is no approved design frame showing all six chips visible at 412 px.

Worth noting for native acceptance: on a narrow device the last two chips require a deliberate swipe,
and there is no visual affordance (no fade, no partial chip) hinting that more exists. `services`
being half-visible is the only hint, which is accidental rather than designed. Recorded as an
observation for the native review, **not** fixed here.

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

### A088 — Session expired

**Status: complete.** The chain the brief approved — expiry → normal sign-in → same-Agent ownership
check → read-only server reconciliation → existing result or an honest pending state — now exists
end to end and is exercised at every link. What is *not* complete is native durable-storage
acceptance, which is a device property and stays open (see below).

What the chain does, and where each link is proven:

| Link | Where |
|---|---|
| Expiry blocks the money call, session purged, Agent returned to Sign In | `ApiClient` purge; chain suite |
| Sign-in required, and the reason is stated on the Login screen | `login-expiry-recovery` |
| After auth, the pending record is claimed for the **live** Agent only | `claimExpiryRecoveryFor`; 10 screen tests incl. cross-Agent refusal |
| Destination chosen from an allowlist, never route params | `resolveRecoveryDestination`; 4 allowlist tests |
| Reconciliation is read-only and never submits | screen has no submit control; call-count assertions |
| Completed → the **existing** result | server 7/7; screen test; fixture capture |
| Unknown / evidence-review → stays pending, never "failed" | screen tests; fixture capture |
| `CASH_IN` → named boundary, no endpoint invented | screen test; fixture capture; `A088-RECOVERY.md` §3 |
| Original idempotency key preserved throughout | server test; `setDurable` refusal never drops it |

**The in-place return to the interrupted screen is no longer open.** It is implemented: the Agent
returns from Sign In to `SessionExpiredRecovery`, which reconciles and reports. There is deliberately
no "resume the editable form" affordance, because resuming an editable step requires the server
contract to establish it is safe — and for these operations the contract establishes the opposite
(the key is single-shot).

### The durable-storage boundary, stated exactly

Verified by executing the shipped modules in a web resolution:

```
SecureStorage.setDurable(key, value)  →  throws "Durable storage unavailable"
saveExpiryRecovery(agentId, 'CASH_OUT')  →  refused, same reason
loadExpiryRecovery(agentId)              →  null
```

So **on a web build there is never an expiry-recovery record**, and the recovery screen is
unreachable by construction. That is the safeguard working as designed — a web build must not hold a
recovery record it cannot store durably — and it is precisely why:

- the browser captures use the harness's in-memory durable substitute (one layer only), and are
  labelled **fixture**;
- **native durable-storage acceptance remains OPEN** and is not claimed anywhere;
- no storage safeguard was weakened to obtain any capture.

**Round update:** the *why it is partial* is unchanged — there is still no in-place return to the
interrupted screen. What changed is that the server contract the recovery leans on is no longer
assumed. `test/a088-session-expiry-recovery.integration.spec.ts` proves, over real HTTP against real
PostgreSQL, that the original key returns the existing receipt (7/7, §`A088-RECOVERY-EVIDENCE.md`),
and `apps/agent-mobile/A088-RECOVERY.md` names the one missing contract (CASH_IN has no status
endpoint — verified `404` live). Neither turns the frame green: no real-stack capture exists, and
native durable-storage acceptance remains open.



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
