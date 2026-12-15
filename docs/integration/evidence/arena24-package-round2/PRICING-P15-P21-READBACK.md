# Pricing P15–P21 — read-back evidence

Branch `arena/2e7ff539-monienaija`. Local only. Browser runs on the 5185 admin-web stack (API 3100, test DB 5433), SUPER_ADMIN, 1440px. Every run recorded zero write requests.

## Results
- **P15 Reopened applied fee version: driven, read-only.** After a fresh login, Fee rules filtered to WALLET_TRANSFER shows the applied rule: flat 2500 minor units, 50 bps, active, priority 0, from 2026-12-15T08:00Z, open-ended, in window, version 1. Capture `assets/p15-fee-readback-wallet-1440.png`. Script `tools/p15-fee-readback.cjs`. Rendered comparison to the approved frame not done.
- **P19 Product configuration (read): driven, read-only.** Products tab shows 9 real products. Most are NOT_CONFIGURED; BANK_TO_WALLET is DISABLED. Capture `assets/p19-products-read-1440.png`. Script `tools/p19-products-read.cjs`. The product configuration editor is not driven; editing needs the governed proposal chain.
- **P20 Commission rule details: not verified.** The Commissions tab has 0 records (real empty state). The details drawer cannot be checked until a commission rule exists. Dependency: governed proposal and apply.
- **P21 Reward rule details: not verified.** The Rewards tab has 0 records (real empty state). Same dependency.
- **P17 Commission editor, P18 Reward editor: not driven.** Authoring drawers exist. Exercising them creates governed maker proposals; not run in this round.
- **P16 Configure a limit profile: unchanged** (not assessed).

## Tab walk notes
- `tools/pricing-tabs-walk.cjs` walks all tabs. Its Products step selected the sidebar button rather than the tab, which produced reward wording in the first pass. The exact-name locator in `tools/p19-products-read.cjs` fixes this. The source copy is correct, and no code change was needed.

## Not done
- No commission or reward rule was created, so no details drawer was verified.
- No fee-version write was made; P15 is a readback of the earlier P06 apply.
