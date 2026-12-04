# Arena 14 — verified Tier 1–3 workflow

**Evidence scope:** synthetic institution and staff on a fresh, marker-guarded, socket-only disposable PostgreSQL deployment. This is a workflow/persistence proof, not regulatory approval or production activation.

## What the browser flow proves

1. A signed-out user cannot see the policy and receives HTTP 401 from protected policy reads and proposal submission.
2. The read-only reference displays proposed Tier 1 limits of ₦50,000 daily outflow / ₦300,000 balance; Tier 2 ₦200,000 / ₦500,000; and Tier 3 ₦5,000,000 / unlimited balance. Reference values cannot be submitted directly.
3. In the positive test deployment, a guarded **test-only deployment fixture**, run before staff sign-in, creates three synthetic active/configured limit profiles and six `WALLET_TRANSFER`/`NGN` rules. The reference-template migration itself creates no profiles, rules, assignments, or institution policy. The preparer selects the already-configured catalogue entries; staff do **not** enter profile codes or create/edit profiles or rules.
4. An MFA `FINANCE_PREPARER` submits exactly one mapping proposal with an effective-from and effective-until interval. A separate MFA `FINANCE_CONTROLLER` reviews the same three tier mappings and the same persisted effective interval, then approves it.
5. A new controller sign-in reopens the saved approval. The disposable database contains one proposal and one approved version, with zero limit assignments. Runtime enforcement remains **off**.

## Not decided by this workflow

The figures remain proposed references. Confirm CBN/sponsor applicability, the in-scope debit routes, whether a shared wallet-wide daily-outflow counter is required, reset timezone, fee basis, commitment-versus-settlement treatment, and reversal/return semantics before any activation. Product-specific limits do not themselves aggregate into a shared wallet-wide counter.
