# Notifications N01–N25: coordinator assessment (post-handoff)

Baseline: branch `arena/2e7ff539-monienaija`, HEAD `4b0884c` (manifest), remote `2259c26`. No push.

## Scope decision

Notification management already exists. This note assesses it against the approved N-frames and Arena 21's acceptance note (`docs/integration/arena-21-customer-notifications-acceptance.md`). It does not rebuild it.

Approved frames: the N01–N25 PNGs are in the untracked design archive `google_drive/MonieNaija-Full-Size-Design-Screens.zip`, under `proposed/`. They were extracted to scratch (`/tmp/vis3/n-approved/`), not committed.

## Checks run at 4b0884c

- `tsc --noEmit` in `apps/admin-web`: exit 0.
- Jest, notification suites (11 suites: m2-notification-*, notification-management, notification-audience-status, notification-event-master, arena4/arena6 operations): 112/112 passed.

## Change in this pass

- `FRAME-CONFORMANCE.csv`: N13 and N14 moved from `not-assessed / none-recorded` to `partial`, with the Arena 21 browser evidence (`assets/n13-customer-c1…c6`). Two rows changed; no other rows touched.

## Layout deviation found (not fixed here)

- Approved N13 is a standalone "Preview customer message" page. The implemented flow is a panel inside Customer 360 (the `CustomerPersonalInformationPanel` / `Customer360Workspace` area). That file is Arena 35's ownership, so it is not edited here.
- Button wording differs: approved "Preview recorded send outcome" vs implemented "Confirm and send". The approved "Save preview" control is not implemented. Recorded as a design limitation, not implemented.
- Capability boundary is unchanged, and is scoped to customer messaging: customer custom messaging supports SMS only. The wider Notifications module is not SMS-only: email template and configuration workflows exist, with Email delivery disabled. Push and in-app are "Unavailable"; agent, staff and group messaging are "Not enabled" (N12). No real messages were sent.

## Tally (N01–N25, from FRAME-CONFORMANCE.csv)

| Layout status | Count |
| --- | --- |
| partial | 8 (N02, N03, N04, N09, N12, N13, N14, N25) |
| visual-unverified | 1 (N01) |
| not-assessed | 16 |
| conforming | 0 |

Workflow acceptance (browser) is recorded for most rows; it is separate from layout conformance. The 16 not-assessed rows keep their existing notes. Notably N05, N06, N15 and N16 have API-only chains, so the browser screen is not driven.

## Open for the notification lane

- Browser-driven layout comparison for N05, N06, N10, N15, N16, N19, N20, N21, N22, N23 and N24 is not done.
- N07 and N08 need per-field and browser propose evidence.
- Real provider credentials, handset receipt and live provider activation remain out of scope.
- N12 agent and staff send authorities stay closed.
