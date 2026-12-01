# B01 Workforce Directory — Real Chromium Browser Acceptance

- Generated: 2026-12-01T13:59:49.770Z
- Browser: Chromium 153.0.8010.0 (headless)
- Database: disposable PostgreSQL `monienaija_b01_browser` with `mn_b01_brw_runtime` / `mn_b01_brw_authority`
- Result: ALL PASSED (11/11)

| Check | Status | Detail |
| --- | --- | --- |
| DB-RUNTIME-SESSION-DENIED | PASS | mn_b01_brw_runtime denied direct SELECT on a2_workforce_sessions |
| SIDEBAR-OPEN-AND-200 | PASS | status=200 adaVisible=true |
| PAGINATION | PASS | limit5=200 page2=200 page1=200 |
| STATE-SEARCH-NO-MATCHES | PASS | Distinct search-with-no-matches state rendered |
| SEARCH-BY-NAME-AND-INSPECT | PASS | search=200 detail=200 redacted=true |
| HANDOFF-TO-ROLE-GOVERNANCE | PASS | card="Verified target · ada.okafor@monienaija.local · ACTIVE" prefilled=true |
| STATE-FAILED-READ-AND-RETRY | PASS | Failed read rendered distinctly and Retry recovered |
| STATE-EMPTY-DIRECTORY | PASS | Empty directory rendered distinctly from no-matches and error |
| FORBIDDEN-OPERATIONS-403 | PASS | navVisible=false apiStatus=403 |
| REVOKED-SESSION-401 | PASS | revokedStatus=401 returnedToLogin=true |
| NO-SENSITIVE-SESSION-FIELDS | PASS | responses=13 leaked=false pageErrors=0 |

## Screenshots
- `01-directory-loaded.png`
- `02-directory-paginated-page2.png`
- `03-directory-search-no-matches.png`
- `04-directory-search-and-detail.png`
- `05-role-governance-handoff.png`
- `06-directory-failed-read.png`
- `07-directory-empty.png`
- `08-revoked-session-401-login.png`
