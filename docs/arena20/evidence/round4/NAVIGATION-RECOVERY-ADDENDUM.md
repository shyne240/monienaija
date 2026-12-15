# Round 4 capture addendum — BANK-GATING recovery

Original `manifest.json` and captures remain unchanged. Original failure: after the
bank-gating shot the harness attempted to use a footer absent on that pushed screen.
The corrected harness was rerun **only for BANK-GATING**, with a fresh synthetic customer
and disposable backend. See `navigation-recovery/manifest.json` and its two images.
The screen gated incomplete input and the in-app back path returned to the Home marker:
2/2 captures, no failures, all four recorded financial/provider-path counters zero.
This is browser evidence, not a physical Android test. No previously accepted transfer
or recovery flow was repeated. Capture timestamps reflect the machine clock.
