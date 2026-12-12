# Agent App — design-to-inventory reconciliation (Arena 3, this round)

**Inputs of record** (both present, opened, page-counted this session):

| File | Pages | SHA-256 |
|---|---|---|
| `MonieNaija-Agent-App-Proposed-Designs-v1.pdf` | **94** | `c0e9869b2e3283ed6ace80d0dad8e19fc7da0324aa0a623c3ee8fca2f6c4b44a` |
| `Agent-Key-Screens-Review (1).pdf` | **12** | `fe7b8a739a6451c28ec7e75f374e569ec97465fe35ddc74463ec55148dc5cfbb` |

Both confirmed by parsing the PDF page tree (`pdfjs-dist`), not inferred from filenames or a
cover-page claim.

**Full draft — 94 pages = 4 front matter + 90 frames.** Page 1 is the cover, pages 2–4 are the
three-page design index, and pages 5–94 carry frames `A001`–`A090` — one frame per page, each
labelled in its own header (`A001 · Startup to sign-in` … `A090 · Claim already redeemed`). The
"90 proposed frames" claim is confirmed by counting the labelled frames, not by subtracting pages.

**Key-screen review — 12 pages, all drawn from the same 90-frame set.** Every page carries a frame
code already present in the full draft:

| Review page | Frame | Title |
|---|---|---|
| 1 | A008 | Agent Home |
| 2 | A013 | C2w recipient empty |
| 3 | A016 | C2w recipient verified |
| 4 | A019 | C2w amount entered |
| 5 | A021 | C2w confirm review |
| 6 | A024 | Fixture success c2w |
| 7 | A033 | W2c confirm blocked storage |
| 8 | A048 | Fixture claim confirm review |
| 9 | A049 | Fixture success claim agent cash payout |
| 10 | A050 | Fixture success claim customer wallet |
| 11 | A062 | Account overview |
| 12 | A080 | Startup animation |

The review is therefore a **subset selection**, not a second design set. It adds no frames that the
full draft lacks, and it changes no status: a screen being "reviewed" says nothing about whether it
is implemented.

**Source inventory:** `.review/agent-app-handoff-354a0459/INVENTORY.md` — **95 states**, each with
exactly one status. Totals re-verified programmatically from the table rows:
Captured (integrated) 69 · Isolated fixture 12 · Missing 8 · Not implemented 3 · Blocked 1 ·
Partial 1 · Reference asset 1 = **95**.

---

## 1. How 90 frames reconcile against 95 states

They are not the same axis, and treating them as 1:1 is what made this look unreconcilable.

- The **95 states** are application states: route + condition + the evidence that was captured.
- The **90 frames** are proposed designs: one per screen state the designer chose to draw.

The relationship is many-to-many, and it reconciles cleanly once both directions are counted.

**Forward (frames → states).** **81 of the 90 frames** correspond to a state already in the
inventory. **9 frames correspond to no inventory state at all** — they are designs for states the
capture pass never enumerated:

| Frame | Title | Why it is not in the 95 |
|---|---|---|
| A081 | Contact details | Proposed sub-screen of Account; inventory captures Account (E1/E2) as one page, not a pushed sub-screen |
| A082 | Services and limits | Same — Account sub-screen, captured inside E1 |
| A083 | Outlets and terminals | Same — Account sub-screen, captured inside E1 |
| A084 | Posting uncertain | Proposed outcome state; inventory has no "uncertain" state, only B11 definitive refusal |
| A085 | Posting failed | Proposed definite-failure outcome; closest inventory state is B11 on Cash→Wallet only |
| A086 | Claim verification | Proposed step inside the claim flow; inventory captures K1 guard + K2 confirm only |
| A087 | Cash-to-Cash unavailable | **Implemented in source already** (see §3), but never captured as its own state |
| A088 | Session expired | Session-expiry handling exists only as inline copy on financial screens |
| A089 | Support empty | Empty Support list; inventory's F1 captures a populated list only |

**Reverse (states → frames).** **90 of the 95 states** map to at least one frame. The 5 that do not:

| State | Status | Why no frame |
|---|---|---|
| `S04` | Blocked | Requires durable secure storage; unreachable in the browser target. Not designed because it is not a screen. |
| `H5` | Partial | "No float wallet provisioned" — a data condition, not a drawn screen |
| `T11` | Captured | Empty filter result; designer did not draw an empty-state variant |
| `N4` | Not implemented | "Dead screen" — exists only as inventory shorthand |
| `N5` | Not implemented | "Documented-only reference plan" — never a screen |

### The reconciliation that matters

The inventory's 12 evidence-less states are the ones the previous round listed as missing. **The
design set now covers 9 of those 12**, which converts "missing, no idea what it should look like"
into "missing, but specified":

| Was missing | Frame now specifies it |
|---|---|
| `A4` Denied — unknown agent | A005 (sign-in refused) |
| `A7` Rotation validation / success | A007 |
| `H6` No receiving number assigned | A079 |
| `H7` Empty recent activity | A008 |
| `K5` Prior-claim recovery notice | A090 |
| `T13` Search / free-text | A051 |
| `T14` Pagination / load more | A051 |
| `E9` Change PIN success | A069 |
| `F8` Agent follow-up reply | A075 |

**Three states remain with neither evidence nor a design frame:** `S04` (blocked by platform, not
a screen), `N4` and `N5` (not screens at all). Nothing is left both unbuilt and unspecified except
those three, and none of them is implementable or desirable.

---

## 2. Frame-by-frame crosswalk

Every frame, its page, and the inventory state(s) it corresponds to. `—` means no inventory state
(the nine listed above).

| Frame | Title | Page | Inventory state(s) |
|---|---|---|---|
| A001 | Startup to sign-in | p5 | S02 |
| A002 | Cold launch sign-in | p6 | S03 |
| A003 | Agent sign-in | p7 | A1 |
| A004 | Sign-in validation | p8 | A2 |
| A005 | Sign-in refused | p9 | A3, A4 |
| A006 | Sign-in ready | p10 | A5 |
| A007 | Fixture credential rotation fi rst login | p11 | A6, A7 |
| A008 | Agent Home | p12 | H1, H8, H7 |
| A009 | Home — fl oat hidden | p13 | H2 |
| A010 | Home — loading | p14 | H3 |
| A011 | Home — connection error | p15 | H4 |
| A012 | Fixture funding account | p16 | N1 |
| A013 | A013 · C2w recipient empty 10:24 ◔ ▰ 100 | p17 | B1 |
| A014 | A014 · C2w recipient validation 10:24 ◔  | p18 | B2 |
| A015 | A015 · C2w recipient not found 10:24 ◔ ▰ | p19 | B3 |
| A016 | A016 · C2w recipient veri fi ed 10:24 ◔  | p20 | B4 |
| A017 | A017 · C2w amount empty 10:24 ◔ ▰ 100% 1 | p21 | B5 |
| A018 | A018 · C2w amount validation 10:24 ◔ ▰ 1 | p22 | B6 |
| A019 | A019 · C2w amount entered 10:24 ◔ ▰ 100% | p23 | B7 |
| A020 | A020 · C2w amount over limit 10:24 ◔ ▰ 1 | p24 | B8 |
| A021 | A021 · C2w con fi rm review 10:24 ◔ ▰ 10 | p25 | B9 |
| A022 | A022 · C2w con fi rm pin entered 10:24 ◔ | p26 | B10 |
| A023 | A023 · C2w outcome denied eligibility 10 | p27 | B11 |
| A024 | A024 · Fixture success c2w 10:24 ◔ ▰ 100 | p28 | B12 |
| A025 | A025 · W2c recipient empty 10:24 ◔ ▰ 100 | p29 | C1 |
| A026 | A026 · W2c recipient validation 10:24 ◔  | p30 | C2 |
| A027 | A027 · W2c recipient not found 10:24 ◔ ▰ | p31 | C3 |
| A028 | A028 · W2c recipient veri fi ed 10:24 ◔  | p32 | C4 |
| A029 | A029 · W2c amount empty 10:24 ◔ ▰ 100% 1 | p33 | C5 |
| A030 | A030 · W2c amount validation 10:24 ◔ ▰ 1 | p34 | C6 |
| A031 | A031 · W2c amount entered 10:24 ◔ ▰ 100% | p35 | C7 |
| A032 | A032 · W2c amount over limit 10:24 ◔ ▰ 1 | p36 | C8 |
| A033 | A033 · W2c con fi rm blocked storage 10: | p37 | C9 |
| A034 | A034 · Fixture success w2c 10:24 ◔ ▰ 100 | p38 | C10 |
| A035 | A035 · C2c recipient pre fl ight 10:24 ◔ | p39 | G1 |
| A036 | A036 · C2c recipient validation 10:24 ◔  | p40 | G2 |
| A037 | A037 · C2c recipient not found 10:24 ◔ ▰ | p41 | G3 |
| A038 | A038 · C2c recipient veri fi ed 10:24 ◔  | p42 | G4 |
| A039 | A039 · C2c amount empty 10:24 ◔ ▰ 100% 1 | p43 | G5 |
| A040 | A040 · C2c amount validation 10:24 ◔ ▰ 1 | p44 | G6 |
| A041 | A041 · C2c amount entered 10:24 ◔ ▰ 100% | p45 | G7 |
| A042 | A042 · C2c amount over limit 10:24 ◔ ▰ 1 | p46 | G8 |
| A043 | A043 · C2c con fi rm review 10:24 ◔ ▰ 10 | p47 | G9 |
| A044 | A044 · C2c con fi rm pin entered 10:24 ◔ | p48 | G10 |
| A045 | A045 · C2c authorize blocked storage 10: | p49 | G11 |
| A046 | A046 · Fixture success c2c 10:24 ◔ ▰ 100 | p50 | G12 |
| A047 | A047 · C2c claim blocked storage 10:24 ◔ | p51 | K1 |
| A048 | Fixture claim con fi rm review | p52 | K2 |
| A049 | Fixture success claim agent cash payout | p53 | K3 |
| A050 | Fixture success claim customer wallet | p54 | K4 |
| A051 | Transactions all | p55 | T1, T13, T14 |
| A052 | Transactions fi lter send money | p56 | T2 |
| A053 | Transactions fi lter cash wallet | p57 | T3 |
| A054 | Transactions fi lter wallet cash | p58 | T4 |
| A055 | A055 · Transactions fi lter c2c sent 10: | p59 | T5 |
| A056 | A056 · Transactions fi lter c2c claim 10 | p60 | T6 |
| A057 | Transactions fi lter bank transfer | p61 | T7 |
| A058 | Transactions fi lter funding | p62 | T8 |
| A059 | Transactions fi lter defunding | p63 | T9 |
| A060 | Transactions fi lter cleared | p64 | T10 |
| A061 | Transaction receipt | p65 | T12 |
| A062 | Account overview | p66 | E1, E2 |
| A063 | Account logout control | p67 | E3 |
| A064 | Signed out | p68 | E4 |
| A065 | Pin manage | p69 | E5 |
| A066 | Pin change form | p70 | E6 |
| A067 | Pin change validation | p71 | E7 |
| A068 | Fixture transaction pin create | p72 | E8 |
| A069 | Fixture transaction pin rotate | p73 | E8b, E9 |
| A070 | Support list | p74 | F1 |
| A071 | Support create empty | p75 | F2 |
| A072 | Support create validation | p76 | F3 |
| A073 | Support create fi lled | p77 | F4 |
| A074 | Support create success | p78 | F5 |
| A075 | Support ticket detail | p79 | F6, F8 |
| A076 | Support list with ticket | p80 | F7 |
| A077 | Fixture send money | p81 | N2 |
| A078 | Fixture bank withdrawal | p82 | N3 |
| A079 | Home — receiving number and services | p83 | H6 |
| A080 | Startup animation | p84 | S01 |
| A081 | Contact details | p85 | **—** |
| A082 | Services and limits | p86 | **—** |
| A083 | Outlets and terminals | p87 | **—** |
| A084 | Posting uncertain | p88 | **—** |
| A085 | Posting failed | p89 | **—** |
| A086 | Claim veri fi cation | p90 | **—** |
| A087 | Cash-to-Cash unavailable | p91 | **—** |
| A088 | Session expired | p92 | **—** |
| A089 | Support empty | p93 | **—** |
| A090 | Claim already redeemed | p94 | K5 |
---

## 3. What this round implemented from the designs

Only changes that trace to a specific frame, with the frame named. Nothing was redesigned.

### A090 · Claim already redeemed — *implemented*

The state was already reachable; the **copy was incomplete and unsafe**. The backend rejects a
second claim with `Transfer already claimed; use receipt recovery`. The app rendered
*"This Cash→Cash transfer has already been claimed."* — which states the fact but not the
consequence. An Agent holding a customer's cash in front of them can read that as "try again" or,
worse, as "the system is confused, pay it out".

The design (A090) is explicit: *"This transfer cannot be paid again"* and *"No new cash handover"*.
Copy now says both, and keeps the backend's own recovery route:

> This Cash→Cash transfer has already been redeemed, so it cannot be paid again. Do not hand over
> any cash for it. Open the transaction receipt to see the authorized redemption.

Covered by a regression test asserting the no-handover instruction specifically.

### A084 / A085 · Posting uncertain vs Posting failed — *implemented (see §4)*

The design separates two outcome states that the app previously collapsed into one. That is the
same defect the brief's item 3 describes, and the design supplies the correct taxonomy.

### A087 · Cash-to-Cash unavailable — *already implemented, verified*

`CashToCashRecipientScreen` already withdraws the "Continue to Amount" progression and shows
*"Do not take cash from a customer for this transfer."* Matches the frame's *"Do not collect cash"*.
**No change made** — recording it as verified rather than claiming new work.

### A088 · Session expired — *already implemented as inline copy, no dedicated screen*

`isBearerSessionExpired401Message` drives *"Your session has expired. Please log in again."* on the
screens that can hit it. The design draws it as a full screen; the app renders it in place. This is
a deliberate difference, not an omission: a dedicated "session expired" screen would require
navigating the Agent away from an in-progress financial review, which is worse than telling them in
position. **Recorded as a known divergence, not a fix.**

### A089 · Support empty — *already implemented, verified*

`SupportScreen` renders a "No Support Requests" empty card. **No change made.**

### A086 · Claim verification — *not implemented, and deliberately not*

The frame draws an identity-verification step. The app's claim flow already verifies beneficiary
identity through the existing OTP/challenge path, and adding a parallel verification screen would
duplicate an authority the backend already enforces. Implementing a UI that appears to be the
verification, while the real check happens elsewhere, is worse than not drawing it. **Needs a
product decision, not code.**

### A081–A083 · Account sub-screens — *not implemented, not a defect*

The design proposes splitting Account into pushed sub-screens. The account page was already given
five labelled sections plus a pinned jump list in an earlier commit (`4bd371ea`), which solves the
same navigation problem within one screen. Splitting it further is a redesign, not a fix, and the
brief forbids redesign. **Recorded as a divergence for the design owner.**

---

## 4. The financial-outcome correction (brief item 3)

This is where the design and the brief agree, and where the previous fix was incomplete.

**What was wrong.** The earlier change only marked *our own timeout* as an unknown outcome. Every
other transport failure — a connection dropped after the request was written, a generic fetch
failure — still rendered *"No network connection. Check your connection and retry."* That sentence
asserts two things that cannot be known: that nothing reached the server, and that retrying is the
next step.

A connection lost **after** the server committed produces the identical client-side rejection as one
that never connected. There is no client-side signal that separates them, and platforms retry
non-idempotent requests on their own. For a financial write the safe reading is the worse one.

**What the design says.** A084 (*"We're checking this transaction… The final result is not confirmed
yet… Do not repeat or pay cash"*) and A085 (*"Not completed… The server confirmed this transaction
failed"*) are different screens for different facts. The old copy was asserting A085 while the
situation was A084.

**What changed.** `NetworkError` now carries a reason rather than a boolean:

| Reason | Meaning | Outcome known? |
|---|---|---|
| `timeout` | we stopped waiting; request was on the wire | **no** |
| `lost-response` | connection died after the request was sent | **no** |
| `transport` | generic fetch failure — indistinguishable from the above | **no** |
| `not-sent` | provably never left the device (body could not be serialised) | yes |

`outcomeUnknown` is now `reason !== 'not-sent'`, so uncertainty is the **default**. Previously a bare
`new NetworkError()` meant "safe to retry", so any path that forgot to pass the flag silently
acquired dangerous copy. The inversion makes forgetting fail safe.

**Reconciliation is unchanged and still uses the original key.** `isAmbiguousOperationOutcome`
returns true for every `NetworkError`, so the pending record keeps its original `Idempotency-Key` and
a retry replays it. Only a 4xx (definitive rejection) retires the key. Tests pin both halves.

**Regressions added** — not only timeout, as the brief required:

- lost response after submission is uncertain, not a safe retry
- generic transport failure is treated as uncertain
- all three financial describers inherit the uncertain copy
- only a provably-unsent request may invite an immediate retry
- an uncertain outcome keeps the idempotency key for reconciliation

Three pre-existing tests that encoded the old "fetch failed means retry" belief were **corrected, not
deleted** — one of them asserted the exact behaviour that was the defect.

---

## 5. Credential decision (brief item 2) — settled, recorded

The open question from the previous round is closed by the business:

- **Temporary credentials stay high-entropy**, staff-issued, and are exchanged for the Agent's
  six-digit passcode during verified first-use rotation. Entropy is not reduced and the exchange is
  not weakened.
- **The transaction PIN is four digits**, separate from the login passcode, with safe legacy
  compatibility (permissive entry, strict on set/change).

This matches what the server already enforces (verified on the running API last round): rotate
requires `newPasscode` to be exactly six numeric digits while `currentPassword` stays permissive;
set/change PIN is strictly four digits while PIN *entry* accepts 4–32.

**No code change was needed for this decision** — the contract was already built this way. What was
outstanding was the decision itself, and it is now recorded. The question will not be raised again.
