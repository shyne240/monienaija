# Arena 3 — Agent Android / backend handoff: publication index (sanitized)

Drive folder: **AGENT-ANDROID-HANDOFF (Arena 3)** — `https://drive.google.com/drive/folders/19PDBCEQOer0lwQknrvbDlgqjVuPt4qVi`
All files below are shared **Anyone with the link → Viewer**. Sanitized: no secrets, signing material,
source archives, builds or credentials on Drive.

## Published / updated this round (2026-12-14)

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

## Key facts at a glance

- **APK source (on origin, verified):** `refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52`
- **Local backend reconciliation candidate (NOT pushed):** `e0a21b9732171c96c53fa4d3b92b90c544aa01a1`
  (base `a7fb62dc44e6c300a620195dd9207b65972c4128` + Arena 22 push `1d8669d7`); proposed transport
  ref `refs/heads/handoff/agent3-backend-reconcile` — requires exact authorization.
- **Build operator (Muse):** exact build command and debug test-signing in `AGENT-ANDROID-TEST-APK-CANDIDATE-HANDOFF`
  §6/§6a; the one missing build input is a real handset-reachable HTTPS isolated-test API URL.
- **Native checks:** all 32 remain **NOT PERFORMED (0 passed)**.
