# Arena35 — Customer and Agent C/G conformance · lane index

- Branch: `arena/519c280c-monienaija` (baseline `2259c262be2f8a026d18a5edf35ee63d8dbc0cee`, verified before editing). Local commits only — no push, merge, deployment, grants or activation.
- Scope: Admin Web Customers + Agents C/G conformance (56 frames) per the ownership manifest (`1-f0BOeHZ-zRuyKVNdHxr8RiAQF125w5B`). Not in this lane: mobile app, Access U/W, shared shell/navigation/components/Notifications (Arena24-owned — coordinated, not edited).
- This index is lane-local. The master index (`arena24-package-round2/CURRENT-INDEX.md`) and the crosswalk (`docs/integration/arena24/FRAME-CONFORMANCE.csv`, `DESIGN-COVERAGE.csv`) are NOT modified.

## Deliverables (this folder)

| File | What |
|---|---|
| `ARENA35-CG-FRAME-RESULTS.csv` | Per-frame results for all 56 C/G frames: layout / wiring / browser verdicts, comparison pct, evidence paths, retained differences, open dependencies. |
| `ARENA35-CG-VISUAL-ASSESSMENT.md` | Comparison record: method, cross-cutting retained differences (shared-shell residual, composition pattern, C04 dependency), notable findings, refusal/recovery paths, verdict summary. |
| `ARENA35-CG-UAT-ROWS-1-13.md` | Lane UAT rows 1–13 (live backend evidence, journeys + statuses incl. the G13 gap and C27 boundary). |
| `comparisons/` | 56 montage triples (approved | implemented | diff overlay) `<FRAME>-montage.png`. |
| `tools/` | Journey and capture tooling (`lib.cjs`, `capture-read-frames*.cjs`, `journey-cg.cjs`, `journey-customers*.cjs`, `journey-final.cjs`, `probe-labels.cjs`). |

## Raw evidence (not committed)

- `/tmp/arena35/captures/` — all captures + journey logs (`journey-log.json`, `journey-customers-log.json`, `journey-customers-3-log.json`, `journey-final-log.json`, `read-frames{,-2,-3}-log.json`, `pixel-stats.csv`) + montages mirror. Sanitized walkthrough evidence published to Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`.
- `approved-renders/cfg/` (untracked) — 63 approved C/G renders from `google_drive/MonieNaija-Full-Size-Design-Screens.zip`; never committed.

## Headline state

- 56/56 frames compared at 1440×1000 (C18 pair is a documented capture-state mismatch; C18 NOT claimed).
- 7 conforming-with-retained-differences · 48 partial · 1 not-verified (C18).
- Open items recorded honestly: C04 reason persistence (backend contract, per `arena24/C04-REASON-CONTRACT-PROPOSAL.md`), G13 execute control not found (funding approved-not-executed), G25 one-time credential receipt unverified, C27 verification completion blocked at the disposable-stack boundary (OTP never stored; notification worker refused by the launcher safety guard), C06 populated wallet table unverified.
- Shared-shell residual (sidebar/top-bar) = Arena24 `one-shell.css`, coordinate don't edit.
