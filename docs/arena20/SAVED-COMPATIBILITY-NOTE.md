# Arena 20 — Compatibility Decision Note: Saving Preference (`saved` / `saved_at`)

Decision status: **legacy rows are NOT grandfathered and saving intent is NOT
inferred.** Per owner direction this cycle: no backfill of unprovable rows, no
one-line grandfather gate, no interpretation of generic creation history as
saving intent. Rows without explicit save-intent evidence remain unclassified
(`saved_at = NULL` → API `saved = false`), untouched and reported here for the
owner's decision.

## 1. What the data looks like today

- Migration `1785753601400`'s backfill matches only histories whose metadata
  carries an explicit intent marker (`saved = true`). No pre-v2 writer emits
  that marker, so **zero pre-existing rows are backfilled — by design**.
- Pre-v2 rows therefore read `saved = false`. Nothing was removed, merged,
  deleted, or reclassified; no existing Saved entry was silently changed.
- `saved_at` survives rollback (migration `down()` retains it; verified by the
  isolated roundtrip test). It is never dropped without explicit approval and
  a verified export.

## 2. How existing recipients remain accessible (current behavior — unchanged)

No consumer filters on `saved` today, so every existing recipient is fully
accessible right now:

- `GET /customers/me/beneficiaries` and `GET /agents/me/beneficiaries` return
  **all non-deleted rows** (`listBeneficiaries` / `listAgentBeneficiaries`:
  owner scope + not-deleted filter only — no `saved` predicate, and no API
  accepts a `saved` query filter).
- `GET …/beneficiaries/:id` returns any non-deleted row regardless of
  `saved_at`.
- API responses expose `saved` as a field (`saved_at != null`); nothing reads
  it for list membership.

## 3. Affected consumers — inventory (recorded BEFORE any behavior change)

These are the surfaces that would be affected **if** Saved ever begins
filtering on `saved`. **No behavior change is made to any of them in this
cycle**; this inventory is the required pre-change record:

| # | Consumer | What it does with the list today | Reads `saved`? |
|---|---|---|---|
| 1 | `apps/customer-mobile/src/screens/authenticated/SavedBeneficiariesScreen.tsx` | Fetches `/customers/me/beneficiaries?limit=100` and renders **every row** (client-side search filter only; empty-state copy explains rows are saved automatically by transfer flows). | No |
| 2 | `apps/customer-mobile/src/screens/authenticated/QuotedSendMoneyScreen.tsx` | Saved-recipient picker filters `beneficiaries` by `isActive && receivingNumber` only; `SavedBeneficiary` interface has no `saved` field (local `saved:` keys are selection state, not the preference). | No |
| 3 | `apps/customer-mobile/src/screens/authenticated/BankTransferScreen.tsx` | "Saved" section lists bank beneficiaries; filter is account-number prefix match only. | No |
| 4 | `apps/customer-mobile/src/screens/authenticated/SendMoneyScreen.tsx` | Does not read `saved`. | No |
| 5 | `apps/customer-mobile/src/screens/authenticated/BankTransferAddBeneficiarySheet.tsx` | Copy only; no list filtering. | No |
| 6 | Backend list/get endpoints (customer me, agent me, bank controllers) | Unfiltered owner-scoped lists as above; `toView` only *exposes* `saved`. | Exposes only |

## 4. If/when Saved begins filtering on `saved` (owner decision required)

Because legacy rows are not grandfathered and intent is not inferred, a future
filter would exclude `saved = false` rows from **unfiltered convenience
lists**. Existing recipients nevertheless remain reachable through paths that
do not depend on list membership:

- **Direct identifier entry / search** — QuotedSendMoney and BankTransfer let
  the user type or prefix-search the account number; resolution goes through
  the normal lookup, not the saved list.
- **Recent recipients** (QuotedSendMoney) — independent of `saved`.
- **`GET …/beneficiaries/:id`** — any non-deleted row, including legacy rows.
- **The rows themselves are never deleted or merged** — exclusion from a
  filtered view is presentation-only and fully reversible.

Rules binding any future change (per owner): identify the consumers above
first (done — this note), change them one by one with explicit approval, keep
evidence labels accurate, and never reintroduce grandfathering or inferred
intent without a new, explicit owner decision.

## 5. Open owner decision (unchanged from the verification report)

1. **Accept** legacy rows reading `saved = false` (zero user-visible impact
   today: the Saved screen shows every non-deleted row and nothing filters).
2. **Supply an authoritative saved-intent source** for a later, evidence-gated
   backfill.
3. **Grandfather-all** — explicitly rejected for now; would require a new
   explicit approval to remove the intent gate.
