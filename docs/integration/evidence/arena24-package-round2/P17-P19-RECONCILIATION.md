# P17–P19 reconciliation: what is accepted and what is missing

Earlier wording said acceptance was preserved and also listed the whole pass as outstanding. This record replaces both.

## Accepted (not repeated; no new governed writes)
- P17 browser chain (`/tmp/p17p`, `bbf99025-…`): maker 201, controller approve 201, execute-create 201, saved rule v1, reopen confirmed.
- P18 browser run 2 (`/tmp/p18r/p18fresh.cjs`): blank-reason review produced zero writes (refusal path). Maker 201 (`cb616304-…`), approve 201, execute-create 201, reopened row `9b843099-…`. The receipt screenshot exists.
- P19 browser run 1 (`/tmp/p19r`): submit 200 (PATCH `/internal/products/{code}`, which creates a PENDING maker change request; it is not a direct write), controller approve 201, stale submit 200. Products-tab apply `1e3e516e-…` execute-modify 200 (version 4). Stale `055804de-…` refused 409, still APPROVED, not replayed.
- P18 run 1 aborted at reopen; the save was recovered from records (approval `5b581dc7-…`, rule `9672aaf5-…`). Not repeated.

## Actually missing
1. P19 S2 maker receipt text was not captured. Needed: the receipt screenshot and text from the maker submission, compared with the approved P19 render.
2. P19 rendered comparison against `approved-renders/P19.png` has not been done.
3. P17 agent-recipient refusal wording in some records is wrong. The proposal was accepted with 201 and later rejected by the checker. It was not a server authorization refusal. This is a records correction, not a new write.
4. P18 refusal wording in repeated records needs the same correction (see item 3).

## Not needed
- A repeat of the P17, P18 or P19 governed journeys. Each already has a complete chain on the real backend.
- Any new approval, execute or apply call. Open approval `055804de-…` must stay labelled and must not be replayed.

## Open design limitations (recorded, not implemented)
- "Save preview" control: no supported endpoint.
- Shared independent-review button: no supported pattern.

## Correction (R5)

- The P19 product edit's "Submit for approval" creates a PENDING `PRODUCT_MODIFY` maker request (`ProductCatalogController.update` calls `governance.requestChange`). It is not a direct PATCH. Execution happens only after an independent approval and `execute-modify`. Earlier notes that called it a direct PATCH are withdrawn.
- The label "Submit for approval" is therefore accurate for the product editor. No new approval mechanism was added.
