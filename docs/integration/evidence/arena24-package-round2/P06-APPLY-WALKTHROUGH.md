# P06/P07 — governed fee proposal, approval, apply (live browser run)

Run: `/tmp/p06/run.cjs` against the admin web on 5185 and the API on 127.0.0.1:3100 (`/api/v1`). Disposable local database only.
Code revision exercised: `b0dd467` plus the uncommitted apply-panel fixes committed in the next commit (requester/approver gate, applied-result copy). See CURRENT-INDEX for the exact tested revision.

Sessions (separate browser contexts, separate principals):
- Maker: FINANCE_PREPARER (INITIATE on `fee_rule.create`/`fee_rule.modify`).
- Checker: FINANCE_CONTROLLER (APPROVE on the same functions); also the executing approver.
- FINANCE_AUDITOR: read-only, used for a refusal.

## Fixture
Product `WALLET_TRANSFER`, currency NGN, flat fee 2500 minor (₦25.00), rate 50 bps (0.5%), effective from `2026-12-15T08:00:00Z` (09:00 WAT), active, no targeting. Reason: "ARENA24 P06 disposable fee proposal, not for production".

## Results
| Check | Result |
|---|---|
| Maker submits through the Create fee rule form (Review → Submit for approval) | Approval `9b315053-10ff-4d86-9a01-048e519ab7f0` REQUESTED |
| Approval payload equals proposal | flatFeeMinor 2500, percentageBps 50, effectiveFrom 2026-12-15T08:00:00Z, currency NGN, productCode WALLET_TRANSFER, isActive true |
| Execute while REQUESTED (API, requester) | 409 "Approval is not consumable: REQUESTED"; 0 rule rows |
| Requester approves own request (API) | 403 ROLE_MISSING (requester lacks APPROVE; this is a role refusal, not proof of identity-level separation) |
| FINANCE_AUDITOR approves (API) | 403 read-only principal |
| Checker approves in Approvals inbox (browser) | APPROVED; approver ≠ requester |
| Checker applies from P06 panel (browser) | Panel reads "Commercial change applied", Application "Applied", effect "flat 2500 minor; rate 0.5%", effective "15 Dec 2026, 09:00 WAT", current clock "scheduled, not yet effective" |
| Approval after apply | CONSUMED at 2026-12-14T21:42:17Z |
| Rule row | flat_fee_minor 2500, percentage_bps 50, effective_from 2026-12-15T08:00Z, effective_to null, is_active true, version 1 |
| Retry execute on consumed approval (API) | 409 "Approval has already been consumed"; rule count stays 1 |
| Reopen (reload, panel) | Consumed approval no longer listed for apply (0 rows) |
| Readback GET `/internal/fee-rules/:id` | 200; values match the row |
| Applied history `/internal/fee-rules/changes/applied` | total 1, consumedAt 2026-12-14T21:42:17Z |
| HTTP errors recorded in either browser session | none |

## Distinction preserved
CONSUMED means the governed change was applied as a saved version. The panel reports "scheduled, not yet effective" because the effective instant is in the future; the rule governs nothing before 15 Dec 2026 09:00 WAT. A future version does not replace the effective rule today. Effective resolution at the current instant was not separately read back in this run.

## Known limits of this evidence
- Identity-level separation is not proven by these fixtures: the requester role does not hold APPROVE, so the refusal is a role refusal. Separation of duties at the identity level needs a principal that holds both INITIATE and APPROVE for the same function. Not created here.
- An earlier run left disposable REQUESTED approval `b2712407-f6fe-4799-9283-c6a65aca5129` (WALLET_TRANSFER/NGN create, not applied). It is inert and no action is required.
- The apply panel was not run against P07's separate "applied result" frame as a rendered comparison; the card above is the rendered applied state.

## Screenshots (assets/)
- r10-p06-01-maker-form.png — maker form with exact values
- r10-p06-02-maker-receipt.png — maker receipt
- r10-p06-04-checker-inbox-card.png — checker's inbox card
- r10-p06-05-checker-apply-panel.png — apply panel before apply
- r10-p06-06-applied-result.png — applied result, scheduled
- r10-p06-07-reopened.png — reopened state
