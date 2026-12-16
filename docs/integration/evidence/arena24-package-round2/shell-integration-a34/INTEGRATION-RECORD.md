# Arena 34 shell integration: focus visibility record (Arena24 lane)

- Source under test: `72fec54` (local, not pushed), on top of local merge `c0f3177` of Arena 34 `beadcd4`.
- Baseline: `2259c26` (ancestor). Arena 35 is not merged. Arena 34 integration remains a pending lane claim for S01, I01, K07 and K08 (visual `partial`, not adopted).

## Finding (from Arena 34, `cc01d3d` and integrated shell run)

Under the sticky command bar, keyboard focus could land on controls hidden beneath it. The skip link also could not be brought into view after scrolling. Scroll-padding was missing.

## Fix (shared shell, Arena24-owned)

- `admin-shell.css`: `.mn-skip-link` is `position: fixed` (was absolute).
- `one-shell.css`: `html { scroll-padding-top: 70px }` at >=1024px, `131px` below 1024px.

## Checks (`scripts/arena24-shell-integration-checks.cjs`, read-only, CUSTOMER_SERVICE, Support Inbox)

| Check | HEAD CSS (before) | Fixed (after) |
|---|---|---|
| Focus not hidden under sticky chrome (programmatic, 20 controls), 1440 | fail (4 hidden) | pass |
| Forward Tab visible below chrome, 1440 | fail (1 hidden) | pass |
| Reverse Shift+Tab visible below chrome, 1440 | fail (4 hidden) | pass |
| Same three checks, 1024 | fail | pass |
| Same three checks, 390 | fail | pass |

- Before-state evidence: `before-fix/*.json`. After-state evidence: `after-fix/*.json`.
- Other after-fix runs, all passing with zero observed writes: filter retention (COMPLIANCE, 1440), role gates (CUSTOMER_SERVICE, COMPLIANCE, RISK_FRAUD at 1440), support table containment (1440, 1024), compact drawer (390).

## Evidence boundary

- Login, navigation and role gates used the real local backend.
- Support ticket and institution list and detail GETs were route-intercepted synthetic fixtures. The disposable database holds no such rows (counts 0). Each run records its fixture counts.
- Every non-GET request other than the local login POST was aborted. Observed writes: 0 in every run.
- Not covered: direct-URL refusal states for unauthorised routes. Role checks cover navigation visibility only. Compact-drawer checks ran at 390px for CUSTOMER_SERVICE only. Risk and Institutions compact checks are not run.
- Visual conformance is not claimed. Layout remains `visual-unverified`. This record does not promote any frame.

## Still open

- Arena 34 `admin-shell.css` review as a shared-shell item is now addressed for focus visibility only. The broader shell review is not closed.
- Real-backend Arena 34 write script not run. Governed P19 acceptance not claimed. P15 fixture-blocked.
- Admin Web Jest on the merged tree: baseline 23 failures. The post-merge run result is not recorded here.
