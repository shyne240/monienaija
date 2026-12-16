# Batch 7–8 browser walkthrough (sanitised)

Harness: `scripts/arena24-notification-browser-checks.cjs` (credentials from `MN_<ROLE>_PASSWORD` only).
Target: local admin-web against the local API. Real records unless marked otherwise.

| Check | Role | Evidence class | Result | Writes |
| --- | --- | --- | --- | --- |
| Based-on line, unloaded and loaded states | SUPER_ADMIN, FINANCE_AUDITOR | real API, read-only | PASS | none |
| Credential line (`provider-credential-handling`) | SUPER_ADMIN, FINANCE_AUDITOR | real API, read-only | PASS | none |
| Result card and change stage card (inspector) | SUPER_ADMIN | real API, read-only | PASS | none |
| Provider stage card (current wording) | SUPER_ADMIN, FINANCE_AUDITOR | real API, read-only | PASS | none |
| N20 provider proposal review card (recorded fields) | SUPER_ADMIN, FINANCE_AUDITOR | real API, read-only | PASS | none |
| Inspector close and reopen of the same row | FINANCE_AUDITOR | real API, read-only | PASS | none |
| Test-Send tab: open, leave, return; submit disabled | FINANCE_AUDITOR | real API, read-only; not submitted | PASS | none |
| N14 saved-card render after confirm (card asserted in viewport, panel captured) | SUPER_ADMIN | browser-intercepted fixture render | PASS | none to API |
| N14 reopen (GET only), reload, unchanged row | SUPER_ADMIN | browser-intercepted fixture render | PASS | zero POSTs |
| N14 auditor history and send access | FINANCE_AUDITOR | real API, read-only | PASS | none |

Limitations
- The N14 saved card was rendered from route-intercepted responses. Those responses never reached the API, and no record was persisted. The database held zero preview and attribution rows before and after.
- No existing saved customer-notification record exists locally. Reopen of a real populated record is not verified.
- The earlier N14 history screenshot captured the Overview after reload and is withdrawn. The panel captures now come from the same run as the card assertion.
- The N03 layout comparison and the separate focused review page are not built. Visual conformance for these frames is not claimed.
- Batch-7 screenshots were re-captured with identifier masks. Only the masked Based-on capture is published.
