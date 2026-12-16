# Compact keyboard, drawer and direct-URL verification (Arena24 lane)

Starting source: ba84467 (compact Institution directory filter fix). Arena 35 pending, not merged. Arena 34 acceptance open. Evidence is local; Drive links are in the condensed manifest.

## Fixture labelling

- Institution list and detail: route-intercepted synthetic responses (`FX-INST-*`). Used only by the Institution directory filter and focus runs.
- Fraud and compliance queues: the disposable database returned its own data (empty queues). No fixture was injected.
- Login, navigation and role gates: real local backend.
- Non-GET requests other than local login are aborted and recorded. Observed writes: 0 in every run.

## Results at 390px (compact)

| Journey | Role | Keyboard focus below sticky header | Drawer open / Escape / focus return / navigate | Local scroll / overflow | Menu visibility |
|---|---|---|---|---|---|
| Fraud case lookup | RISK_FRAUD | 10 controls: programmatic, forward and reverse, 0 hidden | 6 of 6 pass | document width = viewport; no unscrolled overflow | 4 of 4 pass |
| Institution directory | COMPLIANCE | 9 controls: programmatic, forward and reverse, 0 hidden | 6 of 6 pass | table in local scroller; filters stacked (ba84467) | 5 of 5 pass |

Menu visibility checks read the sidebar markup. The sidebar is in the DOM at compact width, but hidden. Visibility here means "present in the menu markup for that role", not "rendered in the open drawer".

## Results at 1440px (desktop recheck)

- Focus (programmatic, forward, reverse): RISK_FRAUD 3 of 3, COMPLIANCE 3 of 3, with 0 hidden controls.
- No shared CSS changed in this step. Shared-shell focus fix (72fec54) was re-run at 1440 for the Support Inbox in the earlier evidence.

## Direct-URL refusal (separate from menu visibility)

The Admin Web shell has no path routes. Views are chosen by state. The only hash route is `#transaction-history/`. Direct links to `#institutions` and `#compliance-cases` do not open their views for any role. The shell shows the dashboard.

| Probe | Protected requests | What rendered |
|---|---|---|
| No session, `/institutions` | 0 | Login form |
| RISK_FRAUD, `#institutions` | 0 | Dashboard ("Welcome back, risk fraud") |
| RISK_FRAUD, `#compliance-cases` | 0 | Dashboard |
| COMPLIANCE, `#institutions` | 0 | Dashboard ("Welcome back, compliance") |
| COMPLIANCE, `#compliance-cases` | 0 | Dashboard |

Interpretation: the direct-link probes show that no protected data is loaded and no view opens by URL, even for roles that have access. They do not show a server refusal. The role gate is the menu and the API, checked separately.

## Not covered

- Compact drawer open and close for Risk & Compliance and Institutions was run through the checker's drawer checks, not a manual pass of every nav item.
- Compact Support Inbox was covered in earlier evidence. Compact Customer and Agent views were not rechecked here.
- Real-backend Institution data is not available. The list and detail responses are synthetic.
- The broader admin-shell.css review remains open.
- Server-side refusal for direct API requests by an unauthorised role was not exercised in this step.
