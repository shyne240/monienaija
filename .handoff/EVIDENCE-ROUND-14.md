# Evidence — round 14: layout verification and nonfinancial captures

Commit range: `cc172e4c` → this commit. Branch `arena/843c38d0-monienaija`.
Every image here was produced by the real app against the real API; no canned responses, no fixture
banner. `.handoff/evidence-round-14/` holds the PNGs.

## 1. The Account jump-row overlap is NOT reproducible

**Outcome: not a defect at this commit. No code changed.**

An earlier capture appeared to show the "JUMP TO" chip row painting over scrolled content. A fresh
capture plus DOM geometry says the overlap is structurally impossible:

| Measurement | Value |
|---|---|
| Nav box | top 64 -> bottom 138; `position: relative`, `z-index: 0`, bg `rgb(255,255,255)` |
| ScrollView box | top **138** -> bottom 850 — begins where the nav ends |
| `elementFromPoint` at nav centre | an element **inside the nav**, at rest and at max scroll |
| Max scroll, 412x915 | 150 px (scrollHeight 862 - clientHeight 712) |
| Max scroll, 360x640 | 453 px |
| After scrolling to the limit | ScrollView top still 138; probe still inside the nav |

The nav is a sibling *above* the ScrollView, and the ScrollView is clipped at the nav's lower edge.
There is no z-order contest, so there is nothing to "fix". The old image was most likely a
mid-layout capture or an artefact of an older revision.

Files: `account-top.png`, `vp412-maxscroll.png`, `vp360-maxscroll.png`.

## 2. Two of six jump chips start off-screen (observation, not fixed)

The chip strip is 906 px of content in a 372 px box. At 412 px wide:

| Chip | Extent | Visible at rest |
|---|---|---|
| overview | 20 -> 127 | yes |
| security | 135 -> 235 | yes |
| contact | 243 -> 387 | yes |
| services | 395 -> 549 | partly (clipped at the 412 edge) |
| network | 557 -> 730 | **no** |
| help | 738 -> 906 | **no** |

The strip scrolls (max `scrollLeft` 534), and after scrolling both `network` and `help` report fully
on-screen. So nothing is unreachable.

Left alone deliberately: horizontal chip strips overflow by convention, the same destinations are
reachable from the Account overview, and no approved frame shows all six chips at 412 px. Recorded
for native acceptance because a user must make a deliberate swipe with no visual cue that more
chips exist — the half-clipped `services` chip is the only hint, and that is incidental.

File: `vp412-strip-end.png`.

## 3. Nonfinancial states captured by ordinary navigation

Two browser runs, no writes, **zero console errors**. 16 frames moved from unverified to verified:

| Frame | Screen | Captured as |
|---|---|---|
| A013 / A017 | Cash->Wallet recipient (empty) | `A013-c2w-recipient-empty.png` |
| A025 | Wallet->Cash recipient (empty) | `A025-w2c-recipient-empty.png` |
| A035 / A087 | Cash->Cash preflight / availability notice | `A035-c2c-recipient-preflight.png` |
| A047 | Claim step 1 (entry state) | `A047-claim-step1.png` |
| A051 | History, all types | `A051-history-all.png` |
| A052 | Filter: send money | `A052plus-filter-wallet_transfer.png` |
| A053 | Filter: cash->wallet | `A052plus-filter-cash_in.png` |
| A054 | Filter: wallet->cash | `A052plus-filter-cash_out.png` |
| A055 | Filter: cash->cash sent | `A052plus-filter-cash_to_cash.png` |
| A056 | Filter: cash->cash claim | `A052plus-filter-cash_to_cash_claim.png` |
| A057 | Filter: bank transfer | `A052plus-filter-external_bank_transfer.png` |
| A058 | Filter: funding | `A052plus-filter-agent_funding.png` |
| A059 | Filter: defunding | `A052plus-filter-agent_defunding.png` |
| A070 | Support list (populated, 4 tickets) | `A070-support-list.png` |
| A071 | Support create (empty) | `A071-support-create-empty.png` |
| A065 | Transaction PIN status (ACTIVE, v1) | `A065-pin-manage.png` |
| A066 | Change PIN form | `A066-pin-change-form.png` |
| A067 | PIN validation — induced refusal | `A067-pin-validation.png` |

### Filter captures were verified, not assumed

The filter text does not appear in the page body, so "a screenshot exists" was not sufficient proof
that pressing a chip did anything. The active chip's computed background was read from the DOM
(`theme.colors.primary.main` = `rgb(10, 61, 37)`) before and after each press:

```
ALL                  selected chip: "All"
filter-cash_to_cash  selected chip: "Cash->Cash sent"
filter-cash_in       selected chip: "Cash->Wallet"
```

Selection genuinely changes, and the rendered rows change with it. Without this check the nine filter
images would have been nine copies of the same unfiltered list.

## 4. What was NOT captured, and why

- **A061 Transaction receipt** — blocked by *data*: no receipt row exists to open. This agent's
  history holds only cancelled sends, so nothing in the list is tappable.
- **A075 Support ticket detail** — needs an existing ticket; creating one is the write at A074.
- **A089 Support empty** — needs an agent with zero tickets; this one has four, and producing the
  state would mean deleting records.
- **A077 / A078 send-money and bank-withdrawal** — the Home entries were absent. **Corrected mid-round:**
  this is not a missing recipient. `nav-send-money` renders only when the capability evaluation allows
  `WALLET_TRANSFER`, and `nav-bank-withdrawal` only for `EXTERNAL_BANK_TRANSFER`. This agent's class
  permits neither, so the screens are unreachable here — a **policy gate**, not data and not a
  fixture. Reaching them needs an agent whose class allows the service.

These are environment gaps, **not** money-movement blockers. That distinction is the whole point of
the reclassification in `.handoff/DESIGN-STATUS-CROSSWALK.md`.

## 5. Verification state at this commit

| Check | Result |
|---|---|
| `tsc --noEmit` (agent app) | clean |
| Jest, agent app | **36 suites / 490 tests** |
| `eslint apps/agent-mobile/src/**` | **0 errors** |
| Backend targeted spec | `agent-cash-to-cash-precondition-codes` 9/9 |

Still open, unchanged: **native Android acceptance**, and **no CI run** backs any figure here.

## 6. Evidence taxonomy — what kind of proof each capture is

| Kind | Frames here | Why |
|---|---|---|
| **Integrated** | A065, A066, A070, A071, A051–A059, A047, A025, A013, A035 | Real app, real API, real DB, ordinary navigation. Nothing substituted. |
| **Induced** | A067 | The state was provoked: a two-digit PIN submitted to the real form, refused by the real validator ("must be exactly 4 digits"). |
| **Fixture-only** | none in this round | The three money-outcome states (A048, A084, A088, A090) remain from the earlier round and stay labelled as fixture. |
| **Native-only** | A001, A080 — still open | Splash→sign-in transition and GIF motion. A web still cannot prove either. |

A067 is deliberately counted as separate from A065/A066: the first two prove a screen renders, the
third proves the screen *refuses* something. Those are different claims and the taxonomy keeps them
apart.
