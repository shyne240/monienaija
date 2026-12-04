# Follow-up (not part of B02) — "Unresolved class" contradicts "STANDARD — Standard (TIER_DEFAULT)"

**Status:** **FIXED** — see `docs/verification/B02-FOLLOW-UP-UNRESOLVED-CLASS-FIX.md` on
`arena/e65d6cbb-monienaija` (draft PR, unmerged). Originally recorded, not fixed on the B02 branch;
separate from the B02 activation work.

## What the screen shows

On the same Customer 360 Overview, for an **ACTIVE** customer whose class of service _is_ assigned:

- **Class of service** card: `Unresolved class`, with an empty _Target class_ selector.
- **Registration review** summary, a few centimetres below: `Customer class: STANDARD — Standard
(TIER_DEFAULT) · Eligible for verified tier`.

Visible in screenshots `07`, `08`, `09`, `11`, `12`, `13` at head `f2151442` and after.

## Why it is a separate issue

Both surfaces are reporting something real, and neither is wrong about its own question:

- The **class card** describes the _pending assignment control_ — it offers staff a target class to
  assign, and with none chosen it has no resolution to show. `Unresolved class` is its "nothing
  selected" state.
- The **review summary** reads the _effective_ configuration, which does have a class: `STANDARD`,
  standard tier mapping, source `TIER_DEFAULT`.

So this is the same class of defect B02 fixed elsewhere — one card stating a _decision state_ while
another states an _effective state_, in vocabulary that reads as a contradiction to an operator. But
it lives in `CustomerClassAssignmentPanel` (a class/limit surface owned outside B02), and resolving
it properly means deciding whether the card should read "No class selected for reassignment" or
whether it should name the effective class when nothing is pending. That is a product decision about
the class-assignment workflow, not about activation state.

## Recommended fix (for the owning stream)

1. Make the card's headline describe the _control_, not the customer: e.g. **"No class selected"**
   rather than **"Unresolved class"**, when an effective class exists.
2. Where an effective class exists, name it: `Currently: STANDARD — Standard (TIER_DEFAULT)`.
3. Keep the "Unresolved class" wording only for the case where **no** effective class is assigned —
   that is the genuine unresolved state, and it is what an operator needs to see.

## Scope note

Deliberately **not** changed here: no file under `CustomerClassAssignmentPanel` or the class APIs was
touched on this branch, and no tier, class or eligibility behaviour changed. The B02 screens continue
to report the effective class exactly as the server returns it.
