# Pricing R5 record: P15, P16, P17, P19, P20, P21 and shared shell

Status: **partial, not conforming.** Every frame below is `partial` (structural and content differences remain). No frame is claimed as conforming. Visual conformance is separate from functional acceptance.

## Revisions

| Item | Revision |
|---|---|
| Branch | `arena/2e7ff539-monienaija` (status `active`) |
| Branch base | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (`arena/5-main-web-integration`) |
| Tested code revision | `3fb3fff819ecdac0fb4898f49b72d629d0ab7cd9` (P15 structural removal and P16 inline page) |
| Prior checkpoint | `81bc23ab270339def4673d94753b2264e44cbaa9` (P20/P21 page composition) |

Reconciliation of earlier checkpoints (all are ancestors of `81bc23a`):

| Revision | Content | Status now |
|---|---|---|
| `8fac975` | P15 checkpoint: empty band removed, legacy fee drawer body removed | Ancestor. Legacy fee branch confirmed gone; product records still use the record drawer (not dead). |
| `c5c09d6` | Batch harness and F02 regional analysis | Ancestor. Harness reused, with fixes in R5 (see below). |
| `b11d65f` | Shared-shell geometry | Ancestor. Present in `one-shell.css` line 36. A superseded 272px declaration remains at line 6 (refinement, not yet removed). |
| `6e1719f` | P18 compact side-card rows | Ancestor. Present: `commercial-authoring__after-rows` (`CommercialAuthoringDrawer.tsx`). |
| `81bc23a` | P20/P21 commission and reward detail pages | Ancestor. Present. |
| `3fb3fff` | P15 header and aside omitted by conditional JSX (not hidden by CSS); P16 limit profile editor as inline page | Tested in this record. |

## Test results (tested revision `3fb3fff`)

- `tsc --noEmit` (admin-web): exit 0.
- Jest, `m2-commercial-catalogue`, `commercial-apply-refresh`, `a2-agent-directory-and-history`, `fee-operator-workflow`: 60/60 passed.
- Earlier suites at `81bc23a`: 96/96 (M2, authoring surfaces, reward drawer, reward proposal, apply panel, applied fee cards) and 67/67 (M2, fee operator, applied fee cards, commercial apply refresh, A2, apply panel).

## Capture method

- Harness: `tools/pricing-editor-capture.cjs` (one login, finance-preparer, normal navigation, no submit). It fails each frame individually and records the failure. It gates each frame on its real surface before capture: the named region for P16, P20 and P21; the exact editor heading for P17 and P19. List text alone does not pass.
- Role harness: `tools/p15-role-capture.cjs` (one login per role, read-only). The preparer password is read from `MN_PREPARER_PASSWORD`. Other role passwords are read at runtime from the existing repository script.
- Viewport: 1440 x 1000 for every frame.
- Data: synthetic records from the existing workspace. The before and after captures use the same role and data. Scroll is aligned to the heading in both.
- Write requests recorded by the harness: `[]` in every run.

## Per-frame results (approved reference against after capture at `3fb3fff`)

Whole-frame figures are from `tools/pixel-compare.py` (threshold 24). Region figures are from `tools/region-breakdown.py` (percent of pixels over threshold).

| Frame | Role / surface | Whole-frame mean abs diff | Whole-frame % over threshold | Sidebar % | Top bar % | Content % | Classification |
|---|---|---|---|---|---|---|---|
| P15 | finance-preparer, saved fee rule page | 13.217 | 9.064 | 6.886 | 11.263 | 6.862 | partial |
| P15 | restricted finance-auditor, saved fee rule page | n/a (region only) | n/a | 6.78 | 11.158 | 6.453 | partial |
| P15 | SUPER_ADMIN, saved fee rule page | n/a (region only) | n/a | 7.401 | 10.954 | 6.453 | partial |
| P16 | finance-preparer, limit profile create page | 12.411 | 8.808 | 6.894 | 11.157 | 7.022 | partial |
| P17 | finance-preparer, commission rule editor | 15.113 | 11.762 | 6.893 | 11.161 | 9.219 | partial |
| P19 | finance-preparer, product configuration editor | 14.507 | 11.554 | 6.87 | 11.161 | 8.871 | partial |
| P20 | finance-preparer, commission rule details page | 13.156 | 9.139 | 6.905 | 11.203 | 6.884 | partial |
| P21 | finance-preparer, reward rule details page | 14.91 | 10.316 | 6.888 | 11.203 | 8.682 | partial |

Sidebar and top-bar figures (6.8–7.4% and 11.0–11.3%) are the shared shell residual. They are the same across every compared frame, so they are a shared-shell discrepancy, not a per-screen result. They are recorded as a discrepancy, not conformance.

Assets (in `assets/r5/`):

- Before and after captures for P16, P17, P19, P20, P21 (`*-before-1440x1000.png`, `*-after-1440x1000.png`).
- P15 after captures: `P15-after-preparer-1440x1000.png`, `P15-after-auditor-1440x1000.png`, `P15-after-super-admin-1440x1000.png`.
- Approved references: `approved/P15-approved.png` to `approved/P21-approved.png` (P18 is recorded on the composition record, not here).
- Difference images and metrics: `diff/<frame>-diff-1440x1000.png` and `diff/<frame>-metrics.json`.

## Role-dependent behaviour (P15)

| Role | Propose a governed change | Notes |
|---|---|---|
| finance-preparer | enabled | Holds `fee_rule.modify`. The apply panel "Approved change · apply" is shown above the tabs, as in the existing role-dependent design. The approved frame does not show it. |
| restricted finance-auditor | present, disabled | Read-only. |
| SUPER_ADMIN | present, disabled | Not granted additional authority to match the reference image. |

No writes were sent in any role run.

## Differences that remain (structural and content)

- Shared shell: sidebar and top bar about 7% and 11% over threshold in every frame. One shared correction is still outstanding (superseded 272px declaration in `one-shell.css`, line 6).
- P15: the apply panel above the tabs is role-dependent and not in the approved frame. Product name shows "Name unavailable with your current access" for the restricted role. This is a permission-scoped value, not a data error.
- P16: the editor is now an inline page. The approved "Actual policy" card and the disabled "Save preview" control are not implemented. "Save preview" is an unsupported control (design limitation). No Save preview was introduced.
- P17 and P19: editor body differences are mostly sample versus real field values and the surrounding registry layout. The shared independent-review pattern named in the approved frames is not implemented (design limitation). Content differences are 8.9–9.2%.
- P20 and P21: the read-only detail pages match the approved composition. The "Open rule-specific editor" button in the approved frame is a design preview and is not implemented as a request.

## Corrections made in this record

- P19 product edit: the "Submit for approval" control is a PATCH `/internal/products/{code}` that creates a PENDING `PRODUCT_MODIFY` maker change request. It is not a direct write. Execution happens only after an independent approval and `execute-modify`. The earlier note calling it a direct PATCH was wrong and is withdrawn in `P17-P19-RECONCILIATION.md`. The label is accurate and was not changed.
- P21 capture: an earlier run recorded a passing capture of the Reward rules list instead of the detail page. The harness now gates each frame on its real surface, and the P21 capture has been retaken.
- P17 agent-recipient and P18 refusal wording: already corrected in UAT rows 4 and 6 and the composition record. These are not server authorization refusals. The proposal was accepted (201) and then rejected by the controller.

## Limits of this record

- These are pixel comparisons on synthetic data. They are not a conformance judgement.
- `tools/pricing-editor-capture.cjs` and `tools/p15-role-capture.cjs` depend on the browser helper `/tmp/ui/lib.cjs`, which is outside the repository. Re-running from a clean checkout needs that helper restored.
- Drive upload of these assets is recorded separately in `CURRENT-INDEX.md` with the file URLs once they exist. Until then they are "saved", not "published".
