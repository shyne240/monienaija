# Arena24 publication corrections — 2026-12-16

Branch `arena/2e7ff539-monienaija`. Starts from `f54b07e`. Local commits only: no push, merge, deployment, governed submission, provider activation or product code change.

## 1. P19 receipt wording

- Arena 33 verified, on disposable local PostgreSQL 18.4 and at 1440×1000, the P19 maker receipt, Back-to-products reload, blank-field refusal and create/modify receipts (`PRICING-R7-RECEIPT-RETURN-ARENA33-RECORD.md`, `PRICING-R8-F1-VALIDATION-AND-REVIEW-RECONCILIATION-ARENA33-RECORD.md`). No approval or execution was made.
- Arena 24 has NOT re-run those flows in its integrated shell. Integration (`4929f71`, `5f02cd4`, `c002565`) was a merge review, not a browser acceptance.
- P19 changed-receipt acceptance in Arena 24 therefore remains unverified in the integrated shell. The earlier "acceptance remains OPEN" wording in `UAT-RECORD.md` describes the R6-era state and is superseded; the "superseded" line is qualified accordingly.
- Governed P19 acceptance is not claimed from the product "Submit for approval" path (direct PATCH).

## 2. Arena 33 R9–R11 (integrated locally, not pushed)

Arena 33 origin tip `c80d0c53e10863dd753f170ef18558954c155aa9` was fetched and merged locally as `6b12b43`. Arena 21 reviewed it with no blocking findings. Arena 24's own checks and remaining gaps are in `PRICING-R9-R11-INTEGRATION-ARENA24-RECORD.md`. The earlier "review running" and "unclassified failures" wording is withdrawn: the 23 failing Admin Web tests reproduce identically at baseline `95e95ab`.

## 3. Publication masking of R7/R8 approval/proposal identifiers

Publication copies are under `publication-masked/assets/`. Originals in `assets/` are unchanged and are NOT for publication. Each masked box covers only the identifier run; labels such as "Approval", "is proposed", "Pending proposal", "REQUESTED" and "COMMISSION_RULE" are kept. Box edges were set from glyph-column measurement on the originals so that the letters "is" are not clipped.

Images changed (6). Source and masked SHA-256 values are in `publication-masked/MASK-LOG.json`.

| Masked copy | Identifiers masked |
|---|---|
| `r7/P19-r7-receipt-1440x1000.png` | 1 approval ID |
| `r7/P19-r7-after-back-1440x1000.png` | 1 pending-proposal ID |
| `r7/P17-r7-after-back-1440x1000.png` | 2 IDs (proposal and rule reference) |
| `r7/P19-r7b-create-receipt-1440x1000.png` | 1 approval ID |
| `r8/P19-f1-repro-baseline-1440x1000.png` | 1 approval ID |
| `r8/P19-r8-complete-create-receipt-1440x1000.png` | 1 approval ID |

R7/R8 images inspected and found to contain no approval or proposal identifier (no copy needed): `r7/P19-r7-refusal`, `r7/P17-r7-receipt`, `r7/P19-r7b-create-after-back`, `r7/P19-r7b-modify-after-back`, `r8/P19-r8-blank-refusal`, `r8/P19-r8-complete-create-after-back`, `r8/P18-r8-refusal`.

All masked copies were inspected at full size after masking. The "is" label is intact on all four receipt rows.

## 4. Full-set image inspection

All 50 committed PNGs in the unpublished range were viewed at full size in this round. No credentials, session tokens, cookies, real personal names or real contact details are visible. Every capture is labelled synthetic (for example `SYNTHETIC ARENA33 R7`, `SYN_R7_*`, `TEMPLATE-DEMO-*`). Masked redaction bars on Notifications captures are present; some cover heading text (for example part of "Decision checks"). This is cosmetic and is recorded, not corrected.

## 5. Historical material not rewritten

Older committed images and records contain approval and proposal identifiers, which are synthetic local-database IDs. These are NOT credentials and NOT real personal data. Git history is not rewritten to remove them. Publication uses the masked copies in section 3. Historical records that quote identifiers in text include `PRICING-R7-RECEIPT-RETURN-ARENA33-RECORD.md`, `PRICING-R8-F1-VALIDATION-AND-REVIEW-RECONCILIATION-ARENA33-RECORD.md`, `UAT-RECORD.md` and the original `assets/` copies. They are not for Drive publication.
