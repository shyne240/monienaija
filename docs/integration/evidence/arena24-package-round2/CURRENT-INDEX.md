# ARENA 24 — CURRENT INDEX (single entry point)

**Live Drive index (single authoritative copy, updated in place):** https://docs.google.com/document/d/1jA7K79lHUspIZO7r-gdarQ1GffCh1guT5lWgOMYYvqA/edit?usp=drivesdk

**Current HEAD:** the commit that carries this file (`git log -1 -- CURRENT-INDEX.md`). **Tested code:** `b7af0f8` for G05–G07 (browser-accepted). **Pricing P06/P07 code:** `a02c42f` (apply panel requester/approver gate and applied-result copy), exercised by the live run in `P06-APPLY-WALKTHROUGH.md`; the run used the panel before the one-line copy change that hides the "no change waiting" line once an application is shown (no behavioural change). **Documentation tips:** `bbb3dcd` (wording), `24f14cc` (activation route reconciliation). Commits `46f85d5` and `b0dd467` are the checkpoint and panel base. Nothing here is pushed. Branch `arena/2e7ff539-monienaija`, local only; nothing pushed, merged, deployed, granted or activated. `af1ab86` is **superseded** and must not be presented as current.

## Current revision: what is tested, and what is not

| Area | Status at `b7af0f8` | Evidence |
|---|---|---|
| G03 Agent record tabs and keyboard | Verified in earlier revision; code unchanged since `af1ab86` for these paths, so the G03 evidence is reused | G03-SCOPE-AND-KEYBOARD.md (af1ab86) |
| G05 onboarding | Live: refusals, save draft and reopen, single submit (run AGT-G05-108242). Frame comparison done: aside and four steps match; Institution selector absent (no contract field); full contract field set kept in fieldsets | G05-G06-G07-FRAME-COMPARISON.md; assets r7-g05-* |
| G06 review detail | Live browser: submitter refused (disabled approve/reject with reason), unapproved shows no activation, independent review and approval. Frame deviations: institution row not on the record; approve reason not persisted (approve sends none) | G06-G07-WALKTHROUGH.md; assets r9-g06-1,2,7 |
| G07 activation | Live browser: approved-application card, activation callout, "After activation" aside, one linked Agent, reopen, repeat and double-click safe. Activation sits inside the review detail (Implemented deviation, pending owner review from separate frame) | G06-G07-WALKTHROUGH.md; LIFECYCLE-APPROVAL-ACTIVATION.md; assets r9-g06-3,4,5,6 |
| Lifecycle | Approval creates a PENDING Agent linked to the application; activation updates that same Agent to ACTIVE (version 1 to 2, same id and created_at); retries and double-clicks create no duplicate | LIFECYCLE-APPROVAL-ACTIVATION.md |
| Affected Agent tests | 66/66 across 8 suites on `b7af0f8` | run 2026-12-14 |
| Pricing P06/P07 (approved fee change applied) | Live browser run in `P06-APPLY-WALKTHROUGH.md`: maker proposal in form, checker approval in inbox, apply from panel. Result: approval CONSUMED, rule row with exact values, effective 15 Dec 2026 09:00 WAT shown as scheduled, not yet effective. Retry refused (409), count stays 1. Reopen verified. Identity-level separation NOT proven (requester role refusal only) | P06-APPLY-WALKTHROUGH.md; assets r10-p06-* |
| Activation route | Both `internal/admin/agents/applications/:id/activate` (AdminModule, UI) and `internal/agents/applications/:id/activate` (AgentModule, earlier API chain) are served. Source is at repo-root `src/` (not `apps/api/src`). Unapproved activation refused 409 with no mutation; activation by SUPER_ADMIN or others depends on `agent.activate`, not hardcoded | ACTIVATION-ROUTE-RECONCILIATION.md; G06-API-REFUSALS-r10.txt |
| Not in this revision | Pricing P10–P21 and Administration; notification management (customers, agents, staff); support-ticket Jest run; `/tmp/g03-live.cjs` UI scoped check; staff WebAuthn, groups/bulk and provider activation remain unavailable and are not enabled; C04 Reason persistence (contract proposal only, not approved) | — |


**Last updated:** 2026-12-14 · branch `arena/2e7ff539-monienaija` (local only; nothing pushed/merged/deployed) · previous code tip `af1ab86` (G03 governed live fixture + keyboard, out-of-scope refusal text, maker/checker boundary; F11 governed reversal `82ac73e`; C04 live `77a47d6`)

## Publication for b7af0f8 (folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`; each file: anyone with link, reader, not discoverable)

| Label | File ID | Complete URL |
|---|---|---|
| CURRENT INDEX b7af0f8 | `1wrdsI-qsomL5wp-A2IFtZAPYPa_pu5QrdXq0NV8AlIw` | https://docs.google.com/document/d/1wrdsI-qsomL5wp-A2IFtZAPYPa_pu5QrdXq0NV8AlIw/edit?usp=drivesdk |
| G06/G07 browser acceptance walkthrough b7af0f8 | `1-RyYKsyKqZUVZ7N-3XNx1kWfZAQurDLjfqTNk5xSH58` | https://docs.google.com/document/d/1-RyYKsyKqZUVZ7N-3XNx1kWfZAQurDLjfqTNk5xSH58/edit?usp=drivesdk |
| G05/G06/G07 frame comparison b7af0f8 | `1yhuxgjJygsvhcmznCCNYP3oC6GAaNC8jAMcvtDnHxB4` | https://docs.google.com/document/d/1yhuxgjJygsvhcmznCCNYP3oC6GAaNC8jAMcvtDnHxB4/edit?usp=drivesdk |
| Application to Agent lifecycle b7af0f8 | `18N9T6Dq5xQoovugyIncXnDhV6h2I5PgbTy3Ax7_Ywok` | https://docs.google.com/document/d/18N9T6Dq5xQoovugyIncXnDhV6h2I5PgbTy3Ax7_Ywok/edit?usp=drivesdk |
| Capture 1 submitter refused | `14d6B598E34cmE7CIMbc7EpBQtz027AG_` | https://drive.google.com/file/d/14d6B598E34cmE7CIMbc7EpBQtz027AG_/view?usp=drivesdk |
| Capture 2 unapproved no activation | `1yELF1swjO_LFjrRyA9ySfKWa5ud0nIri` | https://drive.google.com/file/d/1yELF1swjO_LFjrRyA9ySfKWa5ud0nIri/view?usp=drivesdk |
| Capture 3 activation review | `1K2l2A7R8Cn9QRW9Yh0nxJUbwHD9LUL9d` | https://drive.google.com/file/d/1K2l2A7R8Cn9QRW9Yh0nxJUbwHD9LUL9d/view?usp=drivesdk |
| Capture 4 activation result | `1SxREpeFaUvYlZoll6eg890K4cIipNTZM` | https://drive.google.com/file/d/1SxREpeFaUvYlZoll6eg890K4cIipNTZM/view?usp=drivesdk |
| Capture 5 reopened Agent | `14qkT0YTYtqiYbu_qve9Vg5PaMcTdq-f8` | https://drive.google.com/file/d/14qkT0YTYtqiYbu_qve9Vg5PaMcTdq-f8/view?usp=drivesdk |
| Capture 6 reopened application | `1136UXu_I12wBDH5RfwQ0qoLMcA5hs515` | https://drive.google.com/file/d/1136UXu_I12wBDH5RfwQ0qoLMcA5hs515/view?usp=drivesdk |
| Capture 7 duplicate-safe | `18TV2Abi20bkTev8aHGp1tRppJHmxrcqr` | https://drive.google.com/file/d/18TV2Abi20bkTev8aHGp1tRppJHmxrcqr/view?usp=drivesdk |

Links, each label on its own line and the full URL in a code block:

CURRENT INDEX b7af0f8
```
https://docs.google.com/document/d/1wrdsI-qsomL5wp-A2IFtZAPYPa_pu5QrdXq0NV8AlIw/edit?usp=drivesdk
```

G06/G07 browser acceptance walkthrough b7af0f8
```
https://docs.google.com/document/d/1-RyYKsyKqZUVZ7N-3XNx1kWfZAQurDLjfqTNk5xSH58/edit?usp=drivesdk
```

G05/G06/G07 frame comparison b7af0f8
```
https://docs.google.com/document/d/1yhuxgjJygsvhcmznCCNYP3oC6GAaNC8jAMcvtDnHxB4/edit?usp=drivesdk
```

Application to Agent lifecycle b7af0f8
```
https://docs.google.com/document/d/18N9T6Dq5xQoovugyIncXnDhV6h2I5PgbTy3Ax7_Ywok/edit?usp=drivesdk
```

Capture 1 submitter refused
```
https://drive.google.com/file/d/14d6B598E34cmE7CIMbc7EpBQtz027AG_/view?usp=drivesdk
```

Capture 2 unapproved no activation
```
https://drive.google.com/file/d/1yELF1swjO_LFjrRyA9ySfKWa5ud0nIri/view?usp=drivesdk
```

Capture 3 activation review
```
https://drive.google.com/file/d/1K2l2A7R8Cn9QRW9Yh0nxJUbwHD9LUL9d/view?usp=drivesdk
```

Capture 4 activation result
```
https://drive.google.com/file/d/1SxREpeFaUvYlZoll6eg890K4cIipNTZM/view?usp=drivesdk
```

Capture 5 reopened Agent
```
https://drive.google.com/file/d/14qkT0YTYtqiYbu_qve9Vg5PaMcTdq-f8/view?usp=drivesdk
```

Capture 6 reopened application
```
https://drive.google.com/file/d/1136UXu_I12wBDH5RfwQ0qoLMcA5hs515/view?usp=drivesdk
```

Capture 7 duplicate-safe
```
https://drive.google.com/file/d/18TV2Abi20bkTev8aHGp1tRppJHmxrcqr/view?usp=drivesdk
```

## Superseded: which revision was which (af1ab86 era, historical)

| Thing | Full SHA | Meaning |
|---|---|---|
| **Code tip described by this index** | `af1ab86` | G03 keyboard + scope + maker/checker boundary evidence |
| **Commit carrying this index** | the commit that adds this revision of the file (`git log -1 -- CURRENT-INDEX.md`) | The index does not name its own SHA; it is the commit that last touched this file |
| **Code revision exercised live** | `3dc43b9` (C03/C20/C21/C28/M01/U03) / `6ceedf0` (C15) / `516511b` (C08) / `430271f` (C07) / `0f3e03c` (C05) / `f9aa66a` (C23) / `59ad48b` (C16) / `0d65546` (C10) / `7aeba4c` (C14) / `d9cb437` (C22) | frames changed + driven this round |
| **Last full jest run in one process** | `aaccac1` (1585 passed) | resident reference; per-suite runs are green at each commit |
| **Base of the branch** | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` | `arena/5-main-web-integration` |

## Current artifacts (Google Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`, all public reader)

> Drive IDs are listed in the publication table below; those are the only current published copies.

| Artifact | Local path | Role |
|---|---|---|
| **CURRENT INDEX af1ab86** | `1uCCgSZdy-t27XlkXVY8jFtQomd-Zq06b` | https://docs.google.com/document/d/1uCCgSZdy-t27XlkXVY8jFtQomd-Zq06b/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true |
| G03 scope and keyboard evidence af1ab86 | `1PeY3aKkeX3g7IGUo0Nc_e6zpZpfVK11F` | https://docs.google.com/document/d/1PeY3aKkeX3g7IGUo0Nc_e6zpZpfVK11F/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true |
| Maker/checker boundary af1ab86 | `1JJqJqnU8QALuMkDiabD0gLauo8pggSaa` | https://docs.google.com/document/d/1JJqJqnU8QALuMkDiabD0gLauo8pggSaa/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true |
| Capture G03 keyboard services af1ab86 | `1Eex9UMXrMSJXjbQC0ufL_GZ4lEqwlU_K` | https://drive.google.com/file/d/1Eex9UMXrMSJXjbQC0ufL_GZ4lEqwlU_K/view |
| Frame conformance CSV | `docs/integration/arena24/FRAME-CONFORMANCE.csv` | 168 rows, every axis sums 168 |
| Checkpoint | `docs/integration/evidence/arena24-package-round2/CHECKPOINT.md` | revision ledger, counts, ownership |
| Customer reconciliation | `docs/integration/evidence/arena24-package-round2/CUSTOMER-MODULE-RECONCILIATION.md` | per-frame Customer claim, no overstatement |
| Visual comparisons | `docs/integration/evidence/arena24-package-round2/comparisons/` | approved-vs-implemented montages (C03, C04, C15, C20, C21, C28, M01, U03, + earlier) |
| Walkthroughs | `docs/integration/evidence/arena24-package-round2/WALKTHROUGH-ROUND4.md` | ROUND4/earlier walkthroughs remain valid for their SHAs only |
| Screenshots | `docs/integration/evidence/arena24-package-round2/assets/r4-*.png`, `r4-u03-search.png`, `r4-m01-390.png` | real-browser, sanitized |

## Drive publication (folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`, every file public reader, not discoverable)

Complete URL form: `https://drive.google.com/file/d/<ID>/view`

| Label | File ID | Complete URL |
|---|---|---|
| Frame conformance CSV | `1jbdVntO3okTSlZvMuhI7vuXj5oqOMrQL` | https://drive.google.com/file/d/1jbdVntO3okTSlZvMuhI7vuXj5oqOMrQL/view |
| CHECKPOINT | `1QeypP49dIuS1zEegaDCjocu8Y0gi8YOt` | https://drive.google.com/file/d/1QeypP49dIuS1zEegaDCjocu8Y0gi8YOt/view |
| RECONCILIATION | `1sLkdVQI7qkUEvU-m1rNYxGXCyLUo-cHE` | https://drive.google.com/file/d/1sLkdVQI7qkUEvU-m1rNYxGXCyLUo-cHE/view |
| CURRENT-INDEX | `1HiLN9vljxHaoWvKXlW2b8P7K8_sAl4kE` | https://drive.google.com/file/d/1HiLN9vljxHaoWvKXlW2b8P7K8_sAl4kE/view |
| Comparison C03 | `15NXxn3ByJcKigwBNNljy2spp39ymHwxV` | https://drive.google.com/file/d/15NXxn3ByJcKigwBNNljy2spp39ymHwxV/view |
| Comparison C05 | `1YfrIYbHpOOvD4HpMLdfxtV4MJchyWvXS` | https://drive.google.com/file/d/1YfrIYbHpOOvD4HpMLdfxtV4MJchyWvXS/view |
| Comparison C07 | `1881vDI9ySMZzhN922LguKd4cdhAdXf58` | https://drive.google.com/file/d/1881vDI9ySMZzhN922LguKd4cdhAdXf58/view |
| Comparison C08 | `15RU5yPX5QIBzCNyHdNf0gWdkYGRPXoWf` | https://drive.google.com/file/d/15RU5yPX5QIBzCNyHdNf0gWdkYGRPXoWf/view |
| Comparison C15 | `1-QYzKToXikpWNMOxosEqUulkeBBu9Kw9` | https://drive.google.com/file/d/1-QYzKToXikpWNMOxosEqUulkeBBu9Kw9/view |
| Comparison C20 | `16a55WnrQ2HzpqKK1QsDvLC3pAf4LCrPW` | https://drive.google.com/file/d/16a55WnrQ2HzpqKK1QsDvLC3pAf4LCrPW/view |
| Comparison C21 | `17C89-UJ6TVNNgblcx_3PhSBmMVs9T_za` | https://drive.google.com/file/d/17C89-UJ6TVNNgblcx_3PhSBmMVs9T_za/view |
| Comparison C28 | `1e6eVZdVNtfZlkyd5-sabYzIphqkV06TL` | https://drive.google.com/file/d/1e6eVZdVNtfZlkyd5-sabYzIphqkV06TL/view |
| Comparison M01 | `17X2XKvk7kVQ9FGbSYTslq_4hHxB9YMj1` | https://drive.google.com/file/d/17X2XKvk7kVQ9FGbSYTslq_4hHxB9YMj1/view |
| Comparison F03 | `1lPynDVF5IdTRWbwBY3ceov8l62xy9LXD` | https://drive.google.com/file/d/1lPynDVF5IdTRWbwBY3ceov8l62xy9LXD/view |
| Comparison F04 | `1FlcfR6ImHVMEAzMncgnEqgGgAZsHPkqG` | https://drive.google.com/file/d/1FlcfR6ImHVMEAzMncgnEqgGgAZsHPkqG/view |
| Comparison F05 | `1ppzqv9bs6u7BtXCoFwIfiCVyduko3uo1` | https://drive.google.com/file/d/1ppzqv9bs6u7BtXCoFwIfiCVyduko3uo1/view |
| Comparison F17 | `14uj1g3j7bEQNnUi6kf9ZBjU3eRZoOyp-` | https://drive.google.com/file/d/14uj1g3j7bEQNnUi6kf9ZBjU3eRZoOyp-/view |
| Comparison F19 | `1CwW7mSI74H_UEVLElax42SVwjCP_8X_1` | https://drive.google.com/file/d/1CwW7mSI74H_UEVLElax42SVwjCP_8X_1/view |
| Live capture C03 personal | `1poRpyMDqGZFgYGd1GiI7CQ3rol09TSnc` | https://drive.google.com/file/d/1poRpyMDqGZFgYGd1GiI7CQ3rol09TSnc/view |
| Live capture C05 address evidence | `1CrzrI2ilTtQZ8QtJwTw3tqUAaIkGSfvg` | https://drive.google.com/file/d/1CrzrI2ilTtQZ8QtJwTw3tqUAaIkGSfvg/view |
| Live capture C07 activity | `1IgTOVkx-_UF-t_iVlBNxmir409eVlCLi` | https://drive.google.com/file/d/1IgTOVkx-_UF-t_iVlBNxmir409eVlCLi/view |
| Live capture C08 institutions | `1kqDJU2alMvILS7wXZg3Q2TMNK0a3QciI` | https://drive.google.com/file/d/1kqDJU2alMvILS7wXZg3Q2TMNK0a3QciI/view |
| Live capture C15 classes | `1diW8iOrcVcHSy7if4LJgxConHzqNMdLD` | https://drive.google.com/file/d/1diW8iOrcVcHSy7if4LJgxConHzqNMdLD/view |
| Live capture C20 overview | `1XpEUyml51qAhBdnZstJRDkRxJ9LS70d5` | https://drive.google.com/file/d/1XpEUyml51qAhBdnZstJRDkRxJ9LS70d5/view |
| Live capture C21 suspended overview | `1aRN8cViBv9NwrKPonTFF9KuounQXDOJP` | https://drive.google.com/file/d/1aRN8cViBv9NwrKPonTFF9KuounQXDOJP/view |
| Live capture C28 saved | `1s27OdTNuTqxlqGleGlsaJ-1J62A5TFk7` | https://drive.google.com/file/d/1s27OdTNuTqxlqGleGlsaJ-1J62A5TFk7/view |
| Live capture F03 deposit trace | `18Vhaf94e7pDMSEusQmjio5wxWE2kUbSK` | https://drive.google.com/file/d/18Vhaf94e7pDMSEusQmjio5wxWE2kUbSK/view |
| Live capture F04 withdrawal trace | `1G6lgR8W1br-YdN8pgskh4ciskNaWUtim` | https://drive.google.com/file/d/1G6lgR8W1br-YdN8pgskh4ciskNaWUtim/view |
| Live capture F05 Cash-to-Cash | `1oAi_I0oJHutnmQIU_o8paT5d1ptqfFy-` | https://drive.google.com/file/d/1oAi_I0oJHutnmQIU_o8paT5d1ptqfFy-/view |
| Live capture F17 posted journal | `1IUQF1Njsug7-oLHoVsRj3ZU3crL_vqvy` | https://drive.google.com/file/d/1IUQF1Njsug7-oLHoVsRj3ZU3crL_vqvy/view |
| Live capture F19 failed transfer | `1WuUjyAWTOsQ-r-v3zDns9C3oc4fByCZI` | https://drive.google.com/file/d/1WuUjyAWTOsQ-r-v3zDns9C3oc4fByCZI/view |

**Superseded (do not use as current):** `500c6ca` F11 partial drive, Drive `1rUtzw8hlATDyTP2tuGiJD_avlXBHdgFj`. Superseded by `82ac73e` (F11 governed live reversal, see `F11-LIVE-GOVERNED-REVERSAL.md`).

**Added at `af1ab86`:** `G03-SCOPE-AND-KEYBOARD.md`, `MAKER-CHECKER-BOUNDARY.md`, `assets/r6-g03-services-keyboard-live.png`. Published to Drive (reader, not discoverable), listed in the table below.

**CURRENT PUBLISHED INDEX (use this one):** ARENA24-CURRENT-INDEX-af1ab86

```
https://docs.google.com/document/d/1uCCgSZdy-t27XlkXVY8jFtQomd-Zq06b/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true
```

Superseded: ARENA24-CURRENT-INDEX-00d451b (`1MBPc6Z22rBHO50_akY2wWytNtsxr60zA`). Do not treat it as current.

Not yet uploaded (optional, local only): `r4-c03-personal-layout`, `r4-c08-manage-handoff`, `r4-c15-classes`, `r4-c05-address-evidence`, `r4-c07-activity`, `r4-c20-overview`, `r4-c21-suspended`.

## Honest status in one paragraph (as of `af1ab86`)

Customers: 30 `conforms`, 1 `partial`. C04 is the only partial: the standalone review route `#customer-profile-review` is implemented and was verified live (edit, review, back to draft, save, read-back). The Reason field is still unavailable: `UpdateProfileDto` has no reason field, and no Reason is presented as persisted. Dependency open: `docs/integration/arena24/C04-REASON-CONTRACT-PROPOSAL.md`.

Agents: G03 is partial. The six-tab record is live-verified for the scoped manager: class panels show real class capability once the synthetic Agent has an ACTIVE institution affiliation (created through the governed request, approve, execute chain). Out-of-scope and absent Agents return the same "Record not found". Tabs follow the WAI-ARIA keyboard pattern, and inactive panels have no reachable controls (live). G04–G07, G14, G15–G20, G22–G27 are **not assessed** in this revision.

Finance: F11 is live via the governed chain (`82ac73e`). The identity-level maker≠checker rule is verified at its supported boundary, `test/privileged-action-approval.service.spec.ts` (3/3), and is not claimed as live identity separation (see `MAKER-CHECKER-BOUNDARY.md`). F01–F06, F11, F17, F19 conform as recorded in the tracker; F07–F10 and F12–F15 partial.

Pricing (21) and Administration (25 N-rows, including notification management N01–N25) are **not yet implemented beyond N01 (conforms) and P04/P05 (conforms)**. Notification management stays an explicit tracked requirement. Unsupported staff push, groups/bulk, and provider activation stay unavailable.

Across all 168 frames (tracker `FRAME-CONFORMANCE.csv`, `--check` passes): layout 48 conforms / 31 partial / 89 not-assessed; api_wiring 50 read / 29 write / 89 not-assessed; browser 76 driven / 92 not-driven; evidence 77 real-backend / 2 jest / 89 none. The 89 `not-assessed` frames have no overlay entry and are not claimed as conforming.

## Publication for documentation tip b18d734 (folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`; each file: anyone with link, reader, not discoverable)

This section lists only the round-10 uploads. Earlier b7af0f8 uploads remain in the section above, unchanged.

| Label | File ID | Complete URL |
|---|---|---|
| CURRENT INDEX b18d734 | `1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ` | https://docs.google.com/document/d/1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ/edit?usp=drivesdk |
| P06/P07 apply walkthrough a02c42f | `1RTm7ZwnaOO882b_ltHBQgXANf5HHmAzrgiMZv0LGI_s` | https://docs.google.com/document/d/1RTm7ZwnaOO882b_ltHBQgXANf5HHmAzrgiMZv0LGI_s/edit?usp=drivesdk |
| Activation route reconciliation 24f14cc | `1wDpq5mupfQd6lyp56t7uPBYZz2w_tQjKJPYfv5tVgxM` | https://docs.google.com/document/d/1wDpq5mupfQd6lyp56t7uPBYZz2w_tQjKJPYfv5tVgxM/edit?usp=drivesdk |
| P06 capture applied result | `1AAWHgJtt1myhBSY_UonhrAPcZ29MDyej` | https://drive.google.com/file/d/1AAWHgJtt1myhBSY_UonhrAPcZ29MDyej/view?usp=drivesdk |
| P06 capture maker form | `1nNwO6m8Gh0CNgjE8vGUUkXZodSVslygv` | https://drive.google.com/file/d/1nNwO6m8Gh0CNgjE8vGUUkXZodSVslygv/view?usp=drivesdk |
| Customer staff-message browser run c59f9ff | `1nbFiB7I5mad74XruifkgsMB2PeUK-auBH9NDAyFNpD8` | https://docs.google.com/document/d/1nbFiB7I5mad74XruifkgsMB2PeUK-auBH9NDAyFNpD8/edit?usp=drivesdk |
| N13 customer capture c1-panel c59f9ff | `1MHIzrzPWm5WYLtadP2HYd5ekOhzC0E_L` | https://drive.google.com/file/d/1MHIzrzPWm5WYLtadP2HYd5ekOhzC0E_L/view?usp=drivesdk |
| N13 customer capture c2-link-refused c59f9ff | `1gjUn8Jw9Mewnubk5TKrpryIHFuRocPuU` | https://drive.google.com/file/d/1gjUn8Jw9Mewnubk5TKrpryIHFuRocPuU/view?usp=drivesdk |
| N13 customer capture c3-preview c59f9ff | `1zFua3PYsWL-xF1XIEssbefwENDI1CVin` | https://drive.google.com/file/d/1zFua3PYsWL-xF1XIEssbefwENDI1CVin/view?usp=drivesdk |
| N13 customer capture c4-result c59f9ff | `11C5dQMR3WjgayM78IQS0aHcnWSxY8Z05` | https://drive.google.com/file/d/11C5dQMR3WjgayM78IQS0aHcnWSxY8Z05/view?usp=drivesdk |
| N13 customer capture c5-reopened c59f9ff | `1u2RxVkI-0vgbRbu3GQ8zR6aZt3EgAUlW` | https://drive.google.com/file/d/1u2RxVkI-0vgbRbu3GQ8zR6aZt3EgAUlW/view?usp=drivesdk |
| N13 customer capture c6-no-preference c59f9ff | `1r7hPKkWMiWtzPtLByGYYGI0R2yw7idzI` | https://drive.google.com/file/d/1r7hPKkWMiWtzPtLByGYYGI0R2yw7idzI/view?usp=drivesdk |

Links, each label on its own line and the full URL in a code block:

CURRENT INDEX b18d734
```
https://docs.google.com/document/d/1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ/edit?usp=drivesdk
```

P06/P07 apply walkthrough a02c42f
```
https://docs.google.com/document/d/1RTm7ZwnaOO882b_ltHBQgXANf5HHmAzrgiMZv0LGI_s/edit?usp=drivesdk
```

Activation route reconciliation 24f14cc
```
https://docs.google.com/document/d/1wDpq5mupfQd6lyp56t7uPBYZz2w_tQjKJPYfv5tVgxM/edit?usp=drivesdk
```

**Drive note:** the Drive copy named `ARENA24-CURRENT-INDEX-5f3433d` is the authoritative current index. An interim copy uploaded before the publication rows were added was trashed. The self-row in the uploaded copy shows the interim ID, so use the current URL below.

CURRENT INDEX (current Drive copy)
```
https://docs.google.com/document/d/1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ/edit?usp=drivesdk
```

## Customer staff-message send (c59f9ff; reconciliation 0e65090)

Browser run on the simulated console provider: navigation, link refusal, preview, confirm, history, reopen, and no-preference refusal. Accepted scope: custom SMS on the simulated console provider, one directly seeded preference fixture. Not push, not handset delivery, not full notification-management acceptance. Evidence and N13 channel reconciliation in `CUSTOMER-SEND-BROWSER-RUN.md`. N13 is an implemented deviation (in-panel composer, fixed SMS channel), pending owner review, not approved. Arena 22 agent and staff messaging is unmerged draft source (PR #115, ungranted); not enabled here. Drive copy: https://docs.google.com/document/d/1nbFiB7I5mad74XruifkgsMB2PeUK-auBH9NDAyFNpD8/edit?usp=drivesdk

## Notification administration round (HEAD 6a1c7a0)

- N03 SMS template: maker in browser; checker and executor by API; replay refused. Evidence: `SMS-TEMPLATE-PROPOSAL-CHAIN.md`. Executor is the approving checker by contract (`42fde15` correction); the earlier "separation gap" note was wrong. Role refusal (`ROLE_MISSING`) is not identity evidence.
- Fix 91eb1b4: Email tab no longer requests templates for the SMS-only `customer.staff_message` (was a 400).
- Delivery inspector 69e5ac2: simulated label for console-prefixed references; inferred, stated as such.
- Crosswalk 6a1c7a0: N02, N07, N09, N10, N25 browser read-only; layout not compared.
- Full SHAs and tests: `CHECKPOINT.md`, "Checkpoint: notification administration round".

### Drive publication for this round (folder 1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH; reader, anyone with link, not discoverable)

| Label | File ID | Complete URL |
| --- | --- | --- |
| SMS template proposal chain 6962a73 | `1JHrM1DSRysUiJLVlQMr5gb_OxlpJSNeb2oyV2_ioWwc` | https://docs.google.com/document/d/1JHrM1DSRysUiJLVlQMr5gb_OxlpJSNeb2oyV2_ioWwc/edit?usp=drivesdk |
| N03 SMS template open | `1x2ROe27VrbaKEf9zovx-7snj8yH1KzeT` | https://drive.google.com/file/d/1x2ROe27VrbaKEf9zovx-7snj8yH1KzeT/view?usp=drivesdk |
| N03 server preview | `1vdQ9SGveluqfUMWqeCcSWvUxSomYB1zD` | https://drive.google.com/file/d/1vdQ9SGveluqfUMWqeCcSWvUxSomYB1zD/view?usp=drivesdk |
| N03 submitted | `19Jmq6D5BGmNk98qPsCvDchl67zVozfbD` | https://drive.google.com/file/d/19Jmq6D5BGmNk98qPsCvDchl67zVozfbD/view?usp=drivesdk |

## Email template chain (N04, N21–N22; HEAD f24bc84)

- Round 1 (`7c849cc`): maker in browser; checker, executor and replay refusal by API. Approval `46a7a87c-1390-43a7-aeef-23ee24ded249`; template v2 active; EMAIL channel stays `enabled: false`.
- Round 2 (`d9675bd`): maker in browser; independent FINANCE_CONTROLLER session in browser opened the queue, signed approval and executed. Approval `14f0cc88-4b58-4d65-a19a-af16fd7d05fb` CONSUMED; template v3 active; v2 and v1 inactive. Per-call status codes for the browser steps were not recorded; no 4xx responses were seen.
- Evidence: `EMAIL-TEMPLATE-PROPOSAL-CHAIN.md`. Synthetic data, simulated providers, no email sent.
- Superseded Drive copies: `1eZU5PJp0dfapmDylHTAI_QsrP1gsfbFxV8-UO9PCueQ` (round 10) and `1jA7K79lHUspIZO7r-gdarQ1GffCh1guT5lWgOMYYvqA` (ad4f396). Both are replaced by the single live copy below, which is updated in place.

| Artifact | Drive ID | Link |
| --- | --- | --- |
| ARENA24-EMAIL-TEMPLATE-PROPOSAL-CHAIN-d9675bd | `1tsSXJQqcWOlpZBLOnTPMQjXwljAfCAxw8pkcC45DQt0` | https://docs.google.com/document/d/1tsSXJQqcWOlpZBLOnTPMQjXwljAfCAxw8pkcC45DQt0/edit?usp=drivesdk |

## Provider, Email lifecycle reopen and controlled test-send (f24bc84)

- Provider chain (EMAIL `console`, enabled false): propose SUPER_ADMIN; self-approve 403 (role); checker approve 200 (FINANCE_CONTROLLER); activate 200 (SUPER_ADMIN, MFA); replay 409. Result: CONSOLE_ONLY, not enabled. Proposal `3d4b8116-f8d2-4cff-b606-c0c85d5da943`.
- Email template reopened in the browser: v3 active, subject and body match. EMAIL channel stays disabled.
- Controlled test-send: EMAIL refused 400 `EMAIL_PROVIDER_DISABLED` (copy now says nothing was sent); SMS on the simulated console 201 SENT; non-tester 403.
- Evidence: `PROVIDER-AND-TESTSEND-CHAIN.md`. Simulated provider only. No real provider, credential or message.
- Crosswalk: `FRAME-CONFORMANCE.csv` updated for N03, N04, N08, N11, N20–N24 (`--check` exit 0).

## Known index gaps

- The "C-N12/N13/N14" label reported earlier does not occur anywhere in `docs/integration`; nothing to correct in the repository.
- The self-row in the earlier uploaded copy still shows an interim ID. The live index is the URL in the section above.
