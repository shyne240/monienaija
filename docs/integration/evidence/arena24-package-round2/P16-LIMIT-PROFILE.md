# P16 — Configure a limit profile (evidence)

Status: **partial** (`frame-conformance-overlay.json`, P16). Layout is the profile configurator over the existing limit-catalogue controller. Profile create and edit are direct audited actions (`limit.modify`); threshold rules are not changed here.

## Contract used
- `POST /internal/limit-profiles` (direct, 201) — create. Backend default configuration status is NOT_CONFIGURED.
- `PATCH /internal/limit-profiles/:code` (direct, 200) — edit; requires `version`; stale version → 409.
- `GET /internal/limit-profiles/:code` — reopen.
- Threshold rules: `POST /internal/limit-profiles/:code/rules` (maker-checker). Still on the governed "Propose limit rule" drawer; not part of this frame's layout.

## Changes this round
- Create defaults to NOT_CONFIGURED (was CONFIGURED in the UI, which claimed a profile with no approved rules was configured).
- Change review ("Changes to save") lists only the fields that differ; shows the version step on edit.
- Code format checked inline before save; Create stays disabled until the code and name are valid.
- Close with unsaved edits asks before discarding.
- Stale version (409): keeps the draft, reloads the server version, asks for a fresh save.
- Saved result banner names the code, version and configuration status, with "Open saved profile" (fetches from the server) and Dismiss.

## Browser run (real backend, synthetic profile)
Script `/tmp/p16/run.cjs`, FINANCE_PREPARER:
- create `SYN_P16_MXOLV4EU`: POST 201, banner "Created … (version 1). Configuration status: NOT_CONFIGURED".
- edit name and description: PATCH 200, banner "Saved … (version 2)".
- full page reload, search by code: list shows the code and the edited name.

Screenshots (`assets/`): `p16-create-review-1440.png`, `p16-create-result-1440.png`, `p16-edit-review-1440.png`, `p16-reopened-edited-1440.png`.

## Tests
`apps/admin-web/__tests__/arena24-p16-limit-profile-editor.test.tsx` (5 cases) and `m2-commercial-catalogue.test.tsx` (default expectation changed to NOT_CONFIGURED). Both pass, 25/25.

## Remaining gaps
- Profile detail does not show the rule count or rule summary; rules are reached through the rule registry.
- No rendered comparison against the approved P16 frame.
- Rule-level changes (maker-checker) are not re-verified in this frame.

## Rule count and defaults (this round)
- Profile detail shows "Threshold rules on this profile: N (from the rules registry)" from the `total` of `GET /internal/limit-profiles/:code/rules` (limit.view). A failed read shows "Threshold rules unavailable", never zero. The count does not change the configuration status.
- Browser (`/tmp/p16/summary-browser.cjs`, FINANCE_PREPARER): synthetic profile `SYN_P16_MXOLV4EU` shows 0 from the registry; WRITES []. Screenshot: `assets/p16-profile-rule-summary-1440.png`.
- Default check: backend `createProfile` defaults to NOT_CONFIGURED (`limit-catalog.service.ts`); the UI default now matches it, and the browser-created profile was NOT_CONFIGURED.
