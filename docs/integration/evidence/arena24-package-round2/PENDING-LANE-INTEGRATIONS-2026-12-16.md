# Pending lane integrations — 2026-12-16 (updated after R9–R11 integration)

Status of cross-lane inputs. Acceptance is not claimed for any of them by this file.

## Arena 33 — Pricing (`arena/68f7b849-monienaija`)

- Integrated locally: `c002565` (R6, `c06fd44`), `4929f71` (R7/R7b, `fecdab8`), `5f02cd4` (R8, `1bc3835`).
- Integrated locally: R9–R11 via merge `6b12b43` of origin tip `c80d0c53e10863dd753f170ef18558954c155aa9` (`621fcda` R9, `dbee772` R10, `c90eed7` guard fix, `c80d0c5` R11). Not pushed. No remote merge.
- Independent review: Arena 21 reviewed `c80d0c5` with no blocking findings (limit-rule client validation; product authorization before DTO validation; description/fingerprint consistency and legacy refusal). Arena 24's checks are in `PRICING-R9-R11-INTEGRATION-ARENA24-RECORD.md`.
- Pre-existing failures: 23 Admin Web tests in 7 suites reproduce identically at baseline `95e95ab` and at head. They are not introduced by R9–R11. (The earlier "unclassified" label is withdrawn.)
- Remaining gaps: governed P19 acceptance in the integrated shell; browser evidence for server-side product-create refusal; P15 walk (fixture); triage of the 23 pre-existing failures.

## Arena 34 — Support / Risk / Institutions (`arena/dcf6c215-monienaija`)

- Origin tip: `beadcd4`. Not fetched or merged (per instruction).
- Browser revision conflict: the transport note cites `cc01d3d`; the integrated-shell run records `beadcd4` with an uncommitted `one-shell.css` change and no immutable build SHA. Unresolved.
- Lane visual `partial` claims for S01, I01, K07 and K08 are lane claims and are not adopted until Arena 24 reviews them.
- Shared-shell focus finding (Arena 24 owned, OPEN): sticky command bar partly overlaps the first-row action after auto-scroll at 1024px and 1440px. `admin-shell.css` flagged for Arena 24 shared-shell review.

## Arena 35 — Customer / Agent (`arena/519c280c-monienaija`)

- Origin tip: `aa0041a`. Not fetched or merged (per instruction).
- Corrected-evidence handoff cites `cbdb6d7` and `3b2b65f`, not present in this repository. Unreconciled.
- Dispositions must be merged per row into newer records; whole overlay, CSV or index files must not be copied from another lane.
