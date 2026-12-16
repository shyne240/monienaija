# Arena24 shared-shell design review, round 2 (compact Customer and Agent views)

Status: local evidence only. Nothing pushed, merged, or deployed. Arena 35 remains pending and is not merged. Arena 34 acceptance remains open.

## Revisions
- Tested product code: `ffad8ba` (no product code or shared CSS changed in this round).
- Evidence commit: the commit that adds the checker extensions and this folder (local).
- Baseline Support Inbox recheck: `ba84467` compact Institution filter fix is included in `ffad8ba`.

## Scope and boundaries
- Browser design findings only. Server authorisation was not re-tested in this round, and direct-URL probes were not repeated. Earlier direct-URL probes showed no protected request and no view opened by deep link. Those results are design evidence, not API refusal evidence.
- Fixtures: Support ticket list and detail GETs are route-intercepted synthetic `FX-T-*` rows, labelled in every report. The Customer directory and Agent network use the real local backend, which returned no records (0 customers, 0 agents) for these roles. Login, navigation, and role gates use the real backend.
- Writes: 0 blocked writes and 0 observed writes in every run (non-GET requests other than local login are aborted and counted).
- Credentials are read at runtime by the checker and are not written to any file.

## Checks (all final-checker runs, `failed 0`)

| Journey | Role | Width/height | Checks | Result |
|---|---|---|---|---|
| Support Inbox compact drawer, menu, close, backdrop, drawer scroll | CUSTOMER_SERVICE | 390x844 | 10 | pass |
| Support Inbox keyboard focus below sticky header | CUSTOMER_SERVICE | 390x844 | 3 | pass (12 controls) |
| Support Inbox table local scroll | CUSTOMER_SERVICE | 390x844 | 4 | pass |
| Support Inbox view | CUSTOMER_SERVICE | 390x844 | 3 | pass |
| Support Inbox focus | CUSTOMER_SERVICE | 1024x768 | 3 | pass (desktop regression) |
| Support Inbox table | CUSTOMER_SERVICE | 1024x768 | 4 | pass (desktop regression) |
| Support Inbox focus | CUSTOMER_SERVICE | 1440x900 | 3 | pass (desktop regression) |
| Support Inbox table | CUSTOMER_SERVICE | 1440x900 | 4 | pass (desktop regression) |
| Customer directory compact drawer | CUSTOMER_SERVICE | 390x844 | 10 | pass |
| Customer directory keyboard focus | CUSTOMER_SERVICE | 390x844 | 3 | pass (12 controls) |
| Customer directory view | CUSTOMER_SERVICE | 390x844 | 3 | pass; table in local scroller (820px in 390px) |
| Customer directory view | CUSTOMER_SERVICE | 1440x900 | 3 | pass |
| Agent network compact drawer | AGENT_NETWORK_MANAGER | 390x844 | 10 | pass |
| Agent network keyboard focus | AGENT_NETWORK_MANAGER | 390x844 | 3 | pass (30 controls) |
| Agent network view | AGENT_NETWORK_MANAGER | 390x844 | 3 | pass; no table on this view |
| Agent network view | AGENT_NETWORK_MANAGER | 1440x900 | 3 | pass |
| Compact drawer, short height (drawer scroll) | OPERATIONS | 390x360 | 11 | pass; 5 groups scroll inside the drawer and reach the last item |
| Compact drawer | OPERATIONS | 390x360 | 11 | pass (see above) |
| Compact drawer | COMPLIANCE | 390x844 | 10 | pass |
| Compact drawer, short height | COMPLIANCE | 390x360 | 11 | pass |

Drawer checks (compact mode) now cover: open; Escape closes and returns focus to the menu toggle; close button closes and returns focus; backdrop tap closes and returns focus; each group in turn scrolls inside the drawer when taller than it, with the page not moving; authorised item closes the drawer and navigates; document width equals viewport.

## Findings
1. Shared-shell defects reproduced in this round: none. No shared CSS changed.
2. Customer directory (Arena35 scope C/G, not fixed here): at 390px the status tab strip (All Customers, Active, Pending KYC, Suspended, Closed) is horizontally scrollable, and "Suspended" and "Closed" are cut off at the right edge with no visible scroll affordance. In the focus capture, the strip scrolls sideways to the focused tab, which cuts off the first tabs at the left edge. The overflow is inside a local scroller, so the document width check passes. Recorded for Arena35; not changed here.
3. Drawer at short heights (about 360px tall): the drawer container (not the nav) scrolls the list, and the page does not move. The drawer header scrolls away with the list. This is a minor design note, not a defect in the check results. Not changed here.
4. Accessible focus: focus rings are visible on the header account control and workspace controls in the 390px captures; no control is hidden under the sticky header in any run.

## Gaps
- Server-side refusal of unauthorised API requests was not tested in this round.
- Customer and Agent views have no real records in the disposable database, so table row content, row actions, and record-level reopen were not exercised.
- Compact Support Inbox and Customer rows use synthetic fixture data (labelled `FX-T-*`); the real backend returned no tickets for this role.
- Desktop regression covers Support Inbox focus and table at 1024 and 1440, and Customer and Agent views at 1440. No shared CSS changed.
- Admin-shell.css `overflow-x: clip` broader review: still open.
- Jest: not re-run in this round (no product code changed).
- Arena 35 pending and not merged. Arena 34 acceptance open.

## Files
- `*.json`: checker reports (one per run; `checks`, `results`, `fixtureResponses`, `blockedWrites`, `observedWrites`).
- `*.png`: focus and view captures at the widths listed above (no customer or agent identifiers; directories are empty states, Support Inbox rows are labelled synthetic fixtures).
