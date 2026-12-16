# Arena 4 — completion checklist

> **⚠ SUPERSEDED 2026-12-05 — see `.handoff/CONSOLIDATED-ACCEPTANCE-CHECKLIST.md`.**
> This file is kept for its reasoning and per-check detail, not as the current index.
> Superseded because: its **A3** (`A088 partial — requires a product decision`) is closed: no decision is outstanding, the approved behaviour is implemented. Its B3 row `A088 in-place reauth` closes for the same reason. Buckets A/B/C are otherwise still accurate.
> Do not cite its revision or its open/closed markers without checking the consolidated file.

Three buckets, kept strictly apart: **implementation defects**, **missing acceptance evidence**, and
**external dependencies**. A row may appear in only one bucket; where a defect's *proof* also needs
external access, the defect goes in bucket A and the proof gap is named in its row.

Server commit `1d8669d7`. Client HEAD at time of writing `83c87673`. All work local; nothing pushed.

---

## A. Implementation defects

| # | Defect | Evidence | Severity | Status |
|---|---|---|---|---|
| A1 | **Comment overstates the concurrency mechanism.** The handover branch says "Concurrent reuse is serialised by the `FOR UPDATE` above, so exactly one of two racing handovers can win." Removing `FOR UPDATE` leaves the race passing 12/12 — the secret is single-use because `installation_binding_hash` is `NULL`-ed in the same `UPDATE` that sets `revoked_at`, not because of row locking. | `.handoff/arena22/CONCURRENCY-FINDING.md` §3.1 | Low — behaviour is correct, comment is wrong | Open, **assigned to Arena 22**. Source comment **not** edited: this task was told not to touch that service. |
| A2 | **Single-retry ceiling on registration conflicts.** `registerWithConcurrentRetry` retries exactly once on `23505` against the two live-destination indexes. A request that loses that race twice surfaces a 500 instead of a 409. **The retry — not `FOR UPDATE` — is what holds this invariant**: with the retry present the race yields a clean 409 with or without the lock; with it absent the race yields a 500 either way. | `.handoff/arena22/CONCURRENCY-FINDING.md` §3.2 | Low — **not reachable in the shipped build**; no shipped path is known to produce two consecutive conflicts. | Open, acknowledged. Raised in the Arena 22 handoff because the retry, being the load-bearing component, is worth reviewing. |
| A3 | **A088 session-expired is partial.** Expiry blocks the action and shows the notice, but there is no in-place reauthentication that returns the agent to the pending claim. This is a product gap, not an evidence gap — the fixture proves the block, and no amount of capture would create the missing flow. | `.handoff/DESIGN-STATUS-CROSSWALK.md` A088 | Medium | Open. Requires a product decision, not more testing. |

**No new defect was introduced by this round's work.** `git diff 717dcc26..HEAD -- apps/agent-mobile/src/` is empty; this round added only harness scripts, evidence and documents.

---

## B. Missing acceptance evidence

Everything here is a *proof* gap. None of it is excused by an external dependency unless stated.

### B1 — Closed this round

| Frame | What closed it |
|---|---|
| A089 Support empty | Rendered from the real build on a database that genuinely has no tickets. No deletion involved. |
| A074 Support create success | Real `POST /agents/me/support/tickets` → `SUP-5afc03cd-…`. |
| A075 Support ticket detail | Real `GET` of the created ticket; real `POST …/messages` for the reply (`A075b`). |
| A001 Startup, web | Splash captured on a cold load. Note: the **animation** itself remains native-only (B3). |
| A014/15/16, A026/27/28, A036/37/38 recipient states | Empty, validation and not-found states captured live against the real API. |
| A060 Transactions empty, A060b History | Captured live. |
| A067/A068 Account security and PIN | Captured live; PIN screen shows status only, never a value. |
| A068b/c/d PIN management, create form, validation | Captured live. Form renders the PIN as dots; blank submit shows "Enter your new Transaction PIN." No PIN is set, so `A069` rotation remains open. |

Totals: **26 images, 22 in-sequence steps with 22 matched markers.**

### B2 — Still open, and reachable in principle

| Gap | Why it is still open | What would close it |
|---|---|---|
| **A033 W2C confirm blocked storage** | The storage guard sits at the *confirm* step, which is only reachable after a successful customer resolve. The scratch DB has no customers (bucket C1), so the flow stops at "Customer not found" and never mounts the confirm screen. | A resolvable customer wallet (C1), then capture the guard firing. The guard itself is **not** to be bypassed. |
| **A023 C2W outcome denied eligibility** | Needs a resolved customer to reach the confirm step. | A resolvable customer wallet (C1). |
| **A016/28/38 recipient verified (customer card)** | Same: no customer to resolve. | A resolvable customer wallet (C1). |
| **A018–A022, A029–032, A039–A044 amount/confirm/PIN states** | All downstream of a verified recipient. | A resolvable customer wallet (C1). |
| **A046, A049, A050, A024, A034 success screens** | Require an executed financial write. | A customer who passes the KYC evidence gate (C2) **and** an explicit decision to execute financial writes on a scratch DB. Not attempted. |
| **A061 Transaction receipt** | No transaction row exists. | A completed transaction (C2). |
| ~~**A068/A069 PIN create/rotate flows**~~ | **Partly closed**: management screen, create form and blank-submit validation captured (`A068b`, `A068c`, `A068d`). The PIN renders as dots — no value in any image. | Rotation sequence (A069) still uncaptured; needs a PIN to already be set. No external blocker. |
| **A077 Send money, A078 Bank withdrawal** | Capability-gated; the class that grants them was not provisioned for the synthetic agent. | Provision a class with those capabilities. In principle reachable. |
| **A039/A040/A041/A042 C2C amount states** | Downstream of beneficiary verification. | A resolvable beneficiary (C1). |

### B3 — Missing evidence with an external dependency attached

| Gap | Dependency |
|---|---|
| **A080 Startup animation (60-frame GIF)** | The web target never renders the GIF element, and the splash lasts ~26 ms. Playback cannot be observed in a browser. Needs a physical device. |
| **Native token rotation (APNs/FCM)** | Needs real Firebase configuration and a physical device. Mocked-callback suites are **not** a substitute and are not counted. |
| **Session restoration from durable storage (S04)** | `expo-secure-store` is unavailable on web, and the app correctly refuses to fall back to memory. Confirming restoration needs a device. Deliberately not worked around. |
| **A088 in-place reauth** | Blocked on defect A3 (product gap), not on the environment. |

---

## C. External dependencies

| # | Dependency | Blocks |
|---|---|---|
| C1 | **A resolvable customer wallet**, i.e. a customer who passes `decideTier`'s KYC evidence gate. Every resolvable audit customer is refused at cash-in with `409 "Customer is not eligible for financial access"`. This is server policy, not an app defect. | Most of B2. No app-side change would help. |
| C2 | **Authorisation to execute financial writes** against a scratch database, plus a customer from C1. | All success screens and receipts. Not requested, not attempted. |
| C3 | **Real Firebase project configuration.** | Native push registration and token rotation. |
| C4 | **A physical Android device.** | Startups animation playback, secure-store restoration, native token rotation, and all of `DEVICE-CHECKS-OPEN.md`. |
| C5 | **Push provider activation** (APNs/FCM dispatch). | End-to-end delivery acceptance. Explicitly out of scope by instruction. |

---

## What this round did *not* claim

- It does **not** claim that `FOR UPDATE` is what makes handover safe. The opposite is documented.
- It does **not** claim any transaction success screen, receipt, or PIN-authorized payment was verified.
- It does **not** treat fixture renders as integrated evidence; no image in `browser-captures/` comes from the fixture harness.
- It does **not** count mocked platform-module tests as proof of native token rotation.
- Physical-device acceptance remains **open**.
