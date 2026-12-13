# ARENA 20 — consolidated capture inventory (startup/capture round, 2026-12-12)

Total: 52 sanitized screenshots + `startup-recording.webm` (corrected — shows the approved animated loader on cold launch and session restore) + `startup-recording-pre-fix-blank-loader.webm` (original capture preserved for provenance) + `manifest.json` (machine-readable labels/failures).

Bank fixtures are labeled verbatim in their captions; integrated internal-transfer states are separate captions; bank confirmation remains disabled.

- `01-startup.png` — DUPLICATE: md5 identical to 02-welcome.png (7c4551dbf8e9d467fa5b9a122a14a840). Not a distinct startup frame.
- `02-welcome.png` — Byte-identical to 01-startup.png; see 01-startup.png note.
- `01a-startup-loader.png` — Genuine loader frame: approved brand artwork + 'Loading MonieNaija...' on cold start; no artificial delay.
- `01b-startup-loader-restore.png` — Genuine loader frame during reload session restore ('Loading your MonieNaija account…').
- `03-sign-in.png` — 01 Sign in
- `04-sign-in-cont1.png` — 01 Sign in (continued — scrolled to end)
- `05-login-validation-error.png` — 01 Sign in (validation error)
- `06-login-validation-error-cont1.png` — 01 Sign in (validation error) (continued — scrolled to end)
- `07-registration-phone.png` — 01 Registration (phone)
- `08-registration-verify-phone.png` — 01 Registration (code entry — code not entered)
- `09-registration-details.png` — 01 Registration (details)
- `10-registration-synthetic.png` — 01 Registration (synthetic identity)
- `11-registration-credentials.png` — 01 Registration (credentials)
- `12-onboarding-only.png` — 01 Onboarding-only state (synthetic customer)
- `13-onboarding-kyc-error.png` — 01b Onboarding-only KYC status failure (retry state)
- `14-transfer-initial.png` — 03 Transfer (10-digit field + recipients)
- `15-transfer-match.png` — 03 Transfer (verified match: icon, name, masked number)
- `16-transfer-no-match.png` — 03 Transfer (confirmed no-match)
- `17-transfer-beneficiary-search.png` — 03 Transfer (beneficiary search)
- `18-transfer-review.png` — 03 Transfer (fee review)
- `19-transfer-unfunded-rejection.png` — 03 Transfer (unfunded — definitive rejection)
- `20-transfer-receipt.png` — 02 Receipt (after completed transfer)
- `21-history.png` — 02 Transaction history
- `22-history-no-match.png` — 02 History (no results)
- `23-transaction-detail.png` — 02 Transaction details
- `24-receipt.png` — 02 Receipt
- `25-home.png` — 02 Home (funded balance + recent activity)
- `26-home-cont1.png` — 02 Home (funded balance + recent activity) (continued — scrolled to end)
- `27-history-reopened-failed-row.png` — 02 History (reopened — rejected row, close-up)
- `28-transaction-detail-failed.png` — 02 Transaction details (rejected)
- `29-cards-empty.png` — 02 Cards (empty)
- `30-add-money.png` — 04 Add money (receiving number + Copy/Share)
- `31-add-money-copied.png` — 04 Add money (copied confirmation state)
- `32-profile.png` — 05 Profile
- `33-profile-cont1.png` — 05 Profile (continued — scrolled to end)
- `34-verification.png` — 04 Verify identity
- `35-verification-cont1.png` — 04 Verify identity (continued — scrolled to end)
- `36-transaction-pin.png` — 04 Transaction PIN
- `37-support.png` — 05 Help and support
- `38-report-a-problem.png` — 05 Report a problem
- `39-support-list-with-case.png` — 05 Help and support (one case listed)
- `40-support-ticket-detail.png` — 05 Support ticket detail (reference masked)
- `41-support-ticket-conversation.png` — 05 Support ticket conversation (customer reply)
- `42-transfer-pending-recovery.png` — 03 Transfer (pending recovery after interrupted confirm)
- `43-transfer-pending-status.png` — 03 Transfer (pending recovery — status check)
- `44-credential-recovery.png` — 01 Recovery
- `45-credential-recovery-verify.png` — 01 Recovery (code step — code not entered)
- `46-credential-recovery-set-password.png` — 01 Recovery (choose new passcode — empty)
- `47-credential-recovery-pin.png` — 01 Recovery (transaction PIN purpose)
- `48-home-secondary-empty.png` — 02 Home (secondary, no activity)
- `49-history-empty.png` — 02 History (empty state)
- `50-credential-rotation.png` — 01 Rotation (first login with temporary password)

## Startup evidence notes

- `01-startup.png` and `02-welcome.png` are **byte-identical** (md5 `7c4551dbf8e9d467fa5b9a122a14a840`): both captured the Welcome screen; the loader window is under half a second, so the capture cadence never landed on it.
- `01a-startup-loader.png` / `01b-startup-loader-restore.png` are genuine loader frames extracted from the corrected `startup-recording.webm` (approved artwork visible, no artificial delay).
- `startup-recording.webm` was re-recorded after the LoadingState web first-paint fix; it contains the approved animated loader at cold boot (frame ~0.56 s) and during session restore. The pre-fix capture, in which the loader surface flashed blank on web, is preserved as `startup-recording-pre-fix-blank-loader.webm`.
