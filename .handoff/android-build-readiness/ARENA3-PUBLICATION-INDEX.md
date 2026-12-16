# Arena 3 — Agent Android / backend handoff: publication index (sanitized)

Drive folder: **AGENT-ANDROID-HANDOFF (Arena 3)** — `https://drive.google.com/drive/folders/19PDBCEQOer0lwQknrvbDlgqjVuPt4qVi`
All files below are shared **Anyone with the link → Viewer**. Sanitized: no secrets, signing material,
source archives, builds or credentials on Drive.

## TRANSPORT STATUS (latest — supersedes the "local only" status in earlier docs)

`refs/heads/reconcile/agent-backend-arena22-push-scoped` → **`refs/heads/handoff/agent3-backend-reconcile`**
was pushed on the authorized ref only and verified at exactly
**`e0a21b9732171c96c53fa4d3b92b90c544aa01a1`**. Source transport for review only — no merge, no deployment,
no provider activation, no capability grants, no real messages.

- Branch: https://github.com/shyne240/monienaija/tree/handoff/agent3-backend-reconcile
- Commit: https://github.com/shyne240/monienaija/commit/e0a21b9732171c96c53fa4d3b92b90c544aa01a1
- Compare from base: https://github.com/shyne240/monienaija/compare/a7fb62dc44e6c300a620195dd9207b65972c4128...e0a21b9732171c96c53fa4d3b92b90c544aa01a1
- Pushed Agent APK candidate (unchanged): `refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52`
  (https://github.com/shyne240/monienaija/tree/handoff/agent3-test-apk)

See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` for the push record, pre-push scan and
post-push verification. The candidate review doc is the pre-transport review snapshot. The Muse APK task
was stopped and was not restarted. All 32 native Android checks remain NOT PERFORMED. KYC tier-transition
failure is baseline; browser acceptance remains unresolved. See
`AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` for the build-route finding.

## Published documents (2026-12-14)

| Label | Complete URL |
|---|---|
| AGENT-ANDROID-BACKEND-RECONCILIATION-CANDIDATE-REVIEW | https://docs.google.com/document/d/1qMf_ddTiKNExFzTrTialNUkyGkuPhrmO4rbN6Gy-cek/edit?usp=drivesdk |
| AGENT-ANDROID-BACKEND-RECONCILIATION-CANDIDATE-MANIFEST | https://docs.google.com/document/d/1Dvg2ZuAQ-Uy-djzDft2Afg76Qx3daylFHqaJKs1toSM/edit?usp=drivesdk |
| AGENT-ANDROID-TRANSPORT-EXECUTION-AND-RECONCILIATION-CANDIDATE | https://docs.google.com/document/d/12NJYfE-D-x0C0rO-L0p2loHgyPbBbVnEWZCOjiOoTbs/edit?usp=drivesdk |
| AGENT-ANDROID-TEST-APK-CANDIDATE-HANDOFF | https://docs.google.com/document/d/1hcOdjDy8qjSNbuiZvdMxuPkozABmQkxvp-4MLdlKHr0/edit?usp=drivesdk |
| AGENT-ANDROID-BACKEND-COMPATIBILITY-AND-INTEGRATION-PLAN | https://docs.google.com/document/d/19t1QWtQDr1HC5d8MHFdbjPjZa5HaPqaBDc-wn0tnTXw/edit?usp=drivesdk |
| AGENT-ANDROID-TEST-BUILD-READINESS | https://docs.google.com/document/d/1PFs8LLZPwCHYW_K2JG56-Sd_jr3tFof2bUvAo0cLS50/edit?usp=drivesdk |
| AGENT-ANDROID-DEVICE-RUNBOOK | https://docs.google.com/document/d/1cdSAi3Te1bIYfWNl0hk6-0CtdCXkyBo_HvBQ4ObTNzE/edit?usp=drivesdk |
| AGENT-ANDROID-MISSING-INPUTS-AND-DEPENDENCY-CHECKLIST | https://docs.google.com/document/d/1PASNGpplLV8No4H56CcxSJx5dRbg6tTwbbW77YrXMY8/edit?usp=drivesdk |
| AGENT-ANDROID-SOURCE-TRANSPORT-HANDOFF | https://docs.google.com/document/d/1H9S9WScSBnS_rr3RRakArL3kDSeGSyk9RH_TQKHvnaI/edit?usp=drivesdk |
| AGENT-ANDROID-PUBLICATION-INDEX (this document) | https://docs.google.com/document/d/1C5Y4oMRFfa_Jy2Yff5VRB1phFbV0wWF8eDuOujpcP2Q/edit?usp=drivesdk |
| AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION (new) | https://docs.google.com/document/d/10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg/edit?usp=drivesdk |
| AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING (new) | https://docs.google.com/document/d/16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs/edit?usp=drivesdk |

## Key facts at a glance

- **APK source (on origin, verified):** `refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52`
- **Backend reconciliation candidate (pushed for review, not merged):** `refs/heads/handoff/agent3-backend-reconcile`
  @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (base `a7fb62dc44e6c300a620195dd9207b65972c4128` + Arena 22
  push `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`; merge `e134c3eec151d6edd42f86d874f0832d3f9d31ef`)
- **Build operator:** the Muse APK task was stopped and was not restarted. Build route finding in
  `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING`: GitHub Actions on `ubuntu-latest` is the only concrete
  build-capable mechanism; it requires authorization and a real handset-reachable HTTPS isolated-test API URL.
- **Native checks:** all 32 remain **NOT PERFORMED (0 passed)**.
