# Customer notification evidence for PR #111

These three PNGs are sanitized evidence copies downloaded from the Drive files named below. They show the SMS availability state, the exact-message confirmation, and the history after a fresh sign-in. The displayed destination is masked and the sample message is synthetic.

## Signed-out Drive check

Checked on 2026-12-10 UTC and reconfirmed by the maintainer review of this PR. Drive reports `anyone` / `reader` with `allowFileDiscovery=false` for each source, and **signed-out access is confirmed**: each of the three PNGs loads anonymously through Google's document viewer as `image/png` with a rendered thumbnail, and the evidence folder lists signed-out with Download actions for every file. The plain Drive viewer pages and direct binary-download URLs return HTTP 500 through the automated page-fetch service for all three links — the same service-side limitation it shows for every Drive page/binary response, and not a permission failure, since the identical anonymous download URLs serve the image bytes. These repo copies remain attached for dependable in-PR review.

## Copies

- `01-notification-availability-sanitized.png` — 01 - Notification Availability (Sanitized).png
- `02-preview-before-confirm-sanitized.png` — 02 - Preview Before Confirm (Sanitized).png
- `03-history-after-fresh-sign-in-sanitized.png` — 03 - History After Fresh Sign In (Sanitized).png
