# Pending lane integrations — 2026-12-16

Status of cross-lane inputs at the Arena24 publication handoff. None of these is fetched-and-merged into this branch by this record. Acceptance is not claimed for any of them.

## Arena 33 — Pricing (`arena/68f7b849-monienaija`)

- Integrated locally: `c002565` (R6, `c06fd44`), `4929f71` (R7/R7b, `fecdab8`), `5f02cd4` (R8, `1bc3835`).
- Origin tip now: `c80d0c53e10863dd753f170ef18558954c155aa9` (previously recorded as `621fcda`). Not in the local object store; recorded from origin.
- Pending stack above `1bc3835`, not merged: `621fcda` (R9 backend product validation), `dbee772` (R10 limit-rule client validation), `c90eed7` (product-catalogue guard order and blank-description normalisation), `c80d0c5` (R11 review fixes and unclassified-suite record).
- Scope of the stack: backend product-catalogue validation and route-policy registry (`src/authorization/route-policy-registry.ts`, product-catalogue controller, service, DTOs, integration tests), admin-web commercial authoring contract and drawer, Pricing records R9/R10/R11, and an evidence tool.
- Arena 21 independent review of this stack is running. Do not merge before that review is reconciled.
- R11 caveat: a full admin-web Jest run reported 7 failing suites (1 skipped, 171 total). Those 7 are UNCLASSIFIED. No baseline was run on `621fcda`, so they are not attributed to pre-existing failures or to this stack.
- R10 was re-recorded after a sandbox restart and is tree-identical to its replacement commit, as stated in R11.
- Arena 33 records P19 receipt acceptance as complete. Arena 24 has not re-run it in the integrated shell (see `PUBLICATION-CORRECTIONS-2026-12-16.md`).

## Arena 34 — Support / Risk / Institutions (`arena/dcf6c215-monienaija`)

- Origin tip: `beadcd4`. Not merged here.
- Browser revision conflict: the transport note cites `cc01d3d`, while the integrated-shell run records `beadcd4` with an uncommitted `one-shell.css` change and no immutable build SHA. Unresolved.
- Lane visual `partial` claims for S01, I01, K07 and K08 are lane claims and are not adopted until Arena 24 reviews them.
- Shared-shell focus follow-up: the sticky command bar partially overlaps the first-row action after auto-scroll at 1024px and 1440px. This is an Arena 24 shared-shell item and is open.
- `admin-shell.css` is flagged for Arena 24 shared-shell review.

## Arena 35 — Customer / Agent (`arena/519c280c-monienaija`)

- Origin tip: `aa0041a`. Not merged here.
- The Arena 35 corrected-evidence handoff cites anchors `cbdb6d7` and `3b2b65f`. Neither is in the local repository. Unreconciled.
- Dispositions must be merged per row into newer records. Whole overlay, CSV or index files are not to be copied from another lane.
