# A001–A090 reconciliation — implementation, evidence, revision, open gap (REV 2)

**Revision reconciled:** `ed8c9d829286ba5f280d87f463722ce870a0afcb` (A088 recovery implementation)
on `arena/3be49e6b-monienaija`, plus the prior closeout round (`f62e0286` + A086).
**Date:** 2026-12-13.

> **REV 2 delta (A088 only).** This document supersedes `FRAME-RECONCILIATION-A001-A090.md`
> where the two disagree; the original is preserved untouched and remains the record of the
> prior round. Method unchanged: rebuilt from the frame table and from the capture files
> themselves; where a tick could not be tied to a file it is **withdrawn and explained**, not
> quietly retained. The only row that changes is A088 (plus the headline counts and the A088
> gap row); every other row is carried over verbatim from the original.

---

## 1. Headline counts (corrected)

| Category | Count | Notes |
|---|---|---|
| Frames in the design set | **90** | |
| Implemented | **90** | was 89; A088 moved from partial → implemented at `ed8c9d82` |
| Partial | **0** | was 1 (A088) |
| Unimplemented | **0** | |

| Evidence kind | Count | Notes |
|---|---|---|
| Integrated (real app + real API + real DB) | **26** | |
| Integrated — **historical** | **2** | A035, A087. Captured **before** `f62e0286`; show the pre-implementation notice. |
| Integrated — cancelled row only | **1** | A061. |
| Induced (real stack, state provoked) | **3** | A004, A005, A067. |
| Synthetic fixture (real stack, synthetic *data*) | **2** | A076, A089. |
| Canned fixture (`fetch` replaced) | **5** | A048, A068, A069, A084, A090. (A088 moved out of this bucket — see below.) |
| **Automated verification (chain tests)** | **1** | **A088** — `__tests__/a088-expiry-recovery-chain.test.tsx` 16/16 at `ed8c9d82`; prior canned fixture retained as historical, not counted as the primary kind. |
| Native-only (web cannot prove) | **2** | A001, A080. |
| No capture | **41** | |
| **Tick withdrawn (carried from REV 1)** | **7** | A003, A007, A009, A010, A011, A012, A017. |
| **Total** | **90** | |

**Deduplicated distinct images:** unchanged from REV 1 — several frames share one file
(`03-home.png` backs A008 and A079; `A035` backs A087; `05-support.png` backs A070;
`11-pin-screen.png` backs A065). Distinct images underpinning the 34 non-fixture frames ≈ **29**.
A088 adds **no image** (automated evidence, not a capture).

## 2. Per-frame table (delta rows marked; all others carried verbatim from REV 1)

| Frame | Title | Impl | Evidence kind | Capture file · revision | Open acceptance gap |
|---|---|---|---|---|---|
| A001 | Startup to sign-in | yes | Native-only | none | Native-only: splash→sign-in transition |
| A002 | Cold launch sign-in | yes | Integrated | `01-signin.png` · R7 pre-round build (7ccfb732 lineage) | |
| A003 | Agent sign-in | yes | **none — previously-ticked, withdrawn** | none | No A003-specific file exists. The only Agent sign-in image is the **empty** form (`01-signin.png`), which is A002/A064 evidence. A separate "Agent sign-in" state was never captured. |
| A004 | Sign-in validation | yes | Induced | `A004-signin-validation.png` · R8 f62e0286 | Client-side validation on the real form. |
| A005 | Sign-in refused | yes | Induced | `A005-signin-refused.png` · R8 f62e0286 | Real server refusal: "Invalid credentials". |
| A006 | Sign-in ready | yes | Integrated | `02-signin-filled.png` · R7 pre-round build (7ccfb732 lineage) | |
| A007 | First-login credential rotation | yes | **none — previously-ticked, withdrawn** | none | No credential-rotation capture exists at any revision. `11-pin-screen.png` is the Account **Transaction PIN status card** (A065) — a different screen entirely. |
| A008 | Agent Home | yes | Integrated | `03-home.png` · R7 pre-round build (7ccfb732 lineage) | |
| A009 | Home — float hidden | yes | **none — previously-ticked, withdrawn** | none | No float-hidden capture. `03-home.png` is the only Home image and it shows the float **revealed** ("Hide" affordance present). |
| A010 | Home — loading | yes | **none — previously-ticked, withdrawn** | none | No loading-state capture. The Home loading state is transient and was never shot. |
| A011 | Home — connection error | yes | **none — previously-ticked, withdrawn** | none | No connection-error capture. `08-account-network.png` is the *Account* network section, not the Home connection-error state. |
| A012 | Funding account | yes | **none — previously-ticked, withdrawn** | none | No funding-account capture exists at any revision. |
| A013 | C2W recipient empty | yes | Integrated | `A013-c2w-recipient-empty.png` · R2 7ccfb732 | |
| A014 | C2W recipient validation | yes | none captured | none | Not captured; no blocker recorded. |
| A015 | C2W recipient not found | yes | none captured | none | Not captured; no blocker recorded. |
| A016 | C2W recipient verified | yes | none captured | none | Not captured; no blocker recorded. |
| A017 | C2W amount empty | yes | **none — previously-ticked, withdrawn** | none | No C2W amount capture exists. The crosswalk had assigned A013's **cash-in recipient** image to it; that screen has no amount field. |
| A018 | C2W amount validation | yes | none captured | none | Not captured; no blocker recorded. |
| A019 | C2W amount entered | yes | none captured | none | Not captured; no blocker recorded. |
| A020 | C2W amount over limit | yes | none captured | none | Not captured; no blocker recorded. |
| A021 | C2W confirm review | yes | none captured | none | Not captured; no blocker recorded. |
| A022 | C2W confirm PIN entered | yes | none captured | none | Not captured; no blocker recorded. |
| A023 | C2W outcome denied eligibility | yes | none captured | none | Not captured; no blocker recorded. |
| A024 | C2W success | yes | none captured | none | Not captured; no blocker recorded. |
| A025 | W2C recipient empty | yes | Integrated | `A025-w2c-recipient-empty.png` · R2 7ccfb732 | |
| A026 | W2C recipient validation | yes | none captured | none | Not captured; no blocker recorded. |
| A027 | W2C recipient not found | yes | none captured | none | Not captured; no blocker recorded. |
| A028 | W2C recipient verified | yes | none captured | none | Not captured; no blocker recorded. |
| A029 | W2C amount empty | yes | none captured | none | Not captured; no blocker recorded. |
| A030 | W2C amount validation | yes | none captured | none | Not captured; no blocker recorded. |
| A031 | W2C amount entered | yes | none captured | none | Not captured; no blocker recorded. |
| A032 | W2C amount over limit | yes | none captured | none | Not captured; no blocker recorded. |
| A033 | W2C confirm blocked storage | yes | none captured | none | Storage guard |
| A034 | W2C success | yes | none captured | none | Not captured; no blocker recorded. |
| A035 | C2C recipient preflight | yes | Integrated — HISTORICAL | `A035-c2c-recipient-preflight.png` · R2 7ccfb732, captured BEFORE f62e0286 | Historical: pre-implementation availability notice; NOT an A086 verdict. |
| A036 | C2C recipient validation | yes | none captured | none | Not captured; no blocker recorded. |
| A037 | C2C recipient not found | yes | none captured | none | Not captured; no blocker recorded. |
| A038 | C2C recipient verified | yes | none captured | none | Not captured; no blocker recorded. |
| A039 | C2C amount empty | yes | none captured | none | Not captured; no blocker recorded. |
| A040 | C2C amount validation | yes | none captured | none | Not captured; no blocker recorded. |
| A041 | C2C amount entered | yes | none captured | none | Not captured; no blocker recorded. |
| A042 | C2C amount over limit | yes | none captured | none | Not captured; no blocker recorded. |
| A043 | C2C confirm review | yes | none captured | none | Not captured; no blocker recorded. |
| A044 | C2C confirm PIN entered | yes | none captured | none | Not captured; no blocker recorded. |
| A045 | C2C authorize blocked storage | yes | none captured | none | Storage guard |
| A046 | C2C success | yes | none captured | none | Not captured; no blocker recorded. |
| A047 | C2C claim blocked storage | yes | Integrated | `A047-claim-step1.png` · R2 7ccfb732 | |
| A048 | Claim confirm review | yes | Canned fixture | `/tmp/ag-fixtures/*` — not committed | Financial outcome only reachable after a real write |
| A049 | Claim success — agent cash payout | yes | none captured | none | Not captured; no blocker recorded. |
| A050 | Claim success — customer wallet | yes | none captured | none | Not captured; no blocker recorded. |
| A051 | Transactions all | yes | Integrated | `04-history.png = A051-history-all.png` · R2 7ccfb732 | |
| A052 | Transactions filter send money | yes | Integrated | `A052plus-filter-wallet_transfer.png` · R2 7ccfb732 | |
| A053 | Transactions filter cash/wallet | yes | Integrated | `A052plus-filter-cash_in.png` · R2 7ccfb732 | |
| A054 | Transactions filter wallet/cash | yes | Integrated | `A052plus-filter-cash_out.png` · R2 7ccfb732 | |
| A055 | Transactions filter c2c sent | yes | Integrated | `A052plus-filter-cash_to_cash.png` · R2 7ccfb732 | |
| A056 | Transactions filter c2c claim | yes | Integrated | `A052plus-filter-cash_to_cash_claim.png` · R2 7ccfb732 | |
| A057 | Transactions filter bank transfer | yes | Integrated | `A052plus-filter-external_bank_transfer.png` · R2 7ccfb732 | |
| A058 | Transactions filter funding | yes | Integrated | `A052plus-filter-agent_funding.png` · R2 7ccfb732 | |
| A059 | Transactions filter defunding | yes | Integrated | `A052plus-filter-agent_defunding.png` · R2 7ccfb732 | |
| A060 | Transactions filter cleared | yes | none captured | none | Not captured; no blocker recorded. |
| A061 | Transaction receipt | yes | Integrated (cancelled row) | `A061-receipt-cancelled.png` · R8 f62e0286 | CANCELLED send — proves the receipt screen, not a successful receipt. |
| A062 | Account overview | yes | Integrated | `06-account.png` · R7 pre-round build (7ccfb732 lineage) | |
| A063 | Account logout control | yes | Integrated | `A063-account-logout-control.png` · R8 f62e0286 | Scrolled to reveal "Log Out". |
| A064 | Signed out | yes | Integrated | `A064-signed-out.png` · R8 f62e0286 | Arrived by pressing Log Out, not a cold load. |
| A065 | PIN manage | yes | Integrated | `A065-pin-manage.png = 11-pin-screen.png` · R3 d05d2df2 | |
| A066 | PIN change form | yes | Integrated | `A066-pin-change-form.png` · R3 d05d2df2 | |
| A067 | PIN change validation | yes | Induced | `A067-pin-validation.png` · R3 d05d2df2 | |
| A068 | Transaction PIN create (fixture) | yes | Canned fixture | `/tmp/ag-fixtures/*` — not committed | Financial outcome only reachable after a real write |
| A069 | Transaction PIN rotate (fixture) | yes | Canned fixture | `/tmp/ag-fixtures/*` — not committed | Financial outcome only reachable after a real write |
| A070 | Support list | yes | Integrated | `05-support.png = A070-support-list.png` · R2 7ccfb732 | |
| A071 | Support create empty | yes | Integrated | `A071-support-create-empty.png` · R2 7ccfb732 | |
| A072 | Support create validation | yes | none captured | none | Not captured; no blocker recorded. |
| A073 | Support create filled | yes | none captured | none | Not captured; no blocker recorded. |
| A074 | Support create success | yes | none captured | none | Not captured; no blocker recorded. |
| A075 | Support ticket detail | yes | none captured | none | Not captured; no blocker recorded. |
| A076 | Support list with ticket | yes | Synthetic fixture | `A076-support-list-with-ticket.png` · R8 f62e0286 | Synthetic ticket data; screen and server call are real. |
| A077 | Send money (fixture) | yes | none captured | none | Not captured; no blocker recorded. |
| A078 | Bank withdrawal (fixture) | yes | none captured | none | Not captured; no blocker recorded. |
| A079 | Home — receiving number & services | yes | Integrated | `03-home.png` · R7 pre-round build (7ccfb732 lineage) | Same image as A008; lower half shows the receiving number. |
| A080 | Startup animation | yes | Native-only | none | Native-only: startup GIF motion |
| A081 | Contact details | yes | Integrated | `10-account-contact.png` · R6 6c05e691 | |
| A082 | Services and limits | yes | Integrated | `07-account-services.png` · R6 6c05e691 | |
| A083 | Outlets and terminals | yes | Integrated | `08-account-network.png` · R6 6c05e691 | |
| A084 | Posting uncertain | yes | Canned fixture | `/tmp/ag-fixtures/*` — not committed | Financial outcome only reachable after a real write |
| A085 | Posting failed | yes | none captured | none | Not captured; no blocker recorded. |
| A086 | Claim verification | yes | none captured | none | Implemented f62e0286: tri-state preflight on the existing authorized recipient path. Screenshot blocked by the web durable-storage gate, not by policy. |
| A087 | Cash-to-Cash unavailable | yes | Integrated — HISTORICAL | `A035-c2c-recipient-preflight.png` · R2 7ccfb732 (same screen, availability notice) | Same image as A035; the notice is the A087 state. |
| **A088** | **Session expired** | **yes (REV 2 — was partial)** | **Automated verification (16-step chain) + prior canned fixture (historical)** | chain: `apps/agent-mobile/__tests__/a088-expiry-recovery-chain.test.tsx` @ `ed8c9d82` (16/16); prior fixture not committed | **Implementation gap CLOSED** (allowlisted recovery landing, same-Agent reconciliation, no auto-replay, honest status boundary with the exact missing cash-in status contract). Remaining evidence gaps, open and separate: (a) live visual capture of the expiry state still absent; (b) native-only durable-storage acceptance remains device-only and open — web/test evidence is not native evidence. |
| A089 | Support empty | yes | Synthetic fixture | `A089-support-empty.png` · R8 f62e0286 | Synthetic ticket data; screen and server call are real. |
| A090 | Claim already redeemed | yes | Canned fixture | `/tmp/ag-fixtures/*` — not committed | Financial outcome only reachable after a real write |

## 3. Seven ticks withdrawn — and why this matters (carried verbatim from REV 1)

These frames previously read `Browser = yes`. No file on disk substantiates them. They are recorded
here as corrections, not as new failures:

| Frame | What was claimed | What the files actually show |
|---|---|---|
| A003 | Agent sign-in captured | Only the **empty** form exists (`01-signin.png`), which is A002/A064 evidence |
| A007 | First-login credential rotation | `11-pin-screen.png` is the **Transaction PIN status card** (A065) — a different screen |
| A009 | Home, float hidden | `03-home.png` shows the float **revealed** (a "Hide" affordance is present) |
| A010 | Home, loading | Never shot; transient state |
| A011 | Home, connection error | `08-account-network.png` is the **Account** network section, not Home |
| A012 | Funding account | No such capture at any revision |
| A017 | C2W amount empty | Was mapped to A013's **cash-in recipient** image, which has no amount field |

The A017 error was a straight mis-assignment in the prior crosswalk, visible in
`EVIDENCE-ROUND-14.md` line 58 (`A013 / A017` → one image). The others look like blank-claim
defaults that were never revisited.

**A035 stays explicitly historical.** It is retained, unmodified and labelled, because it is
genuine evidence of the screen *before* the A086 preflight existed. It is **not** evidence of an
eligibility verdict and must not be read as one.

## 4. What would close the remaining gaps (REV 2)

| Gap | What is needed |
|---|---|
| A001, A080 | Native device: splash→sign-in transition and the loading GIF's motion |
| A086 verdict | Native device: the claim form cannot mount on web (durable storage is native-only) |
| A088 live capture (evidence only) | A real expiry state rendered on a device or induced against a live API — implementation itself is closed at `ed8c9d82` |
| A088 native durable-storage acceptance | Physical device: `expo-secure-store` round-trip for the preserved record. **Separate from web evidence; not claimed by REV 2** |
| A061 successful receipt | A real Cash→Cash send that COMMITS. This environment has only CANCELLED sends. |
| A003, A007, A009–A012, A017 | Ordinary captures; none is blocked by policy or data |
| A068, A069, A048, A084, A090 | Remain canned-fixture by design; closing needs real financial writes |
