# ARENA 20 — Local Credential Validator: Windows Instructions (sanitized)

Run this on **your machine** against **your** copy of the credential file. The validator
script itself stays in the workspace/Git (never on Drive); this document contains only
instructions. The exact commit SHA and file path are provided in the conversation reply.

## What you need

- Windows PowerShell (built into Windows — no installs, no dependencies).
- Your filled credential file, e.g. `sandbox-credentials.txt`.
- The script `arena20-local-credential-validator.ps1` (from the workspace at the commit
  given in the chat reply; file path `scripts/arena20-local-credential-validator.ps1`).

## Steps

1. Put the script and your credential file in the same folder (any folder, e.g. `C:\temp\monie-validation`).
2. Open **Windows PowerShell** (Start → type `PowerShell` → Enter).
3. Change to that folder:
   ```powershell
   cd C:\temp\monie-validation
   ```
4. Run the validator:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\arena20-local-credential-validator.ps1 -Path .\sandbox-credentials.txt
   ```
5. Wait for it to finish (one request per provider, 25-second timeout each — at most
   two requests in total). **Copy the entire output block back into the conversation.** The
   output is safe to paste: it contains no values, fragments, encoded credentials, or
   provider response bodies — only line numbers, classifications, and status codes.

The parser uses **explicit whitelisted field names** from your labels (no shape guessing,
no order guessing, no credential swapping). Missing, duplicate and unknown assignments are
reported by field name / line number only.

Optional offline regression test on your machine (no network):
`powershell -ExecutionPolicy Bypass -File .\arena20-local-credential-validator.native-test.ps1`

## Reading the output

| Field | Meaning |
|---|---|
| `PARSED_FIELDS` | Whitelisted fields found in your labelled file, as `FIELD@line` (names and line numbers only) |
| `MISSING_FIELDS` | Whitelisted fields not present in the file (names only) |
| `DUPLICATE_FIELDS` | Fields assigned more than once (`FIELD@lines`) — that provider is skipped, never swapped |
| `UNKNOWN_LINES` | Lines that look like assignments but match no whitelisted field (line numbers only) |
| `RESULT=PASS` | **Documented positive success semantics only** — Monnify: HTTP 200 + `requestSuccessful` + access token present; Dojah: HTTP 200 **plus the documented response shape** (boolean `valid` flag); unexpected 200 bodies stay INCONCLUSIVE. A generic non-401 (incl. 422/403/404) is **never** treated as success |
| `RESULT=REJECTED` | Documented credential rejection (HTTP 401, or Monnify `requestSuccessful=false`). **Not** treated as proof values are swapped — expiry, revocation, or wrong environment are equally possible |
| `RESULT=INCONCLUSIVE` | Any non-401 without documented positive success (422, 403, 400, generic 404, 5xx), HTTP 200 without the documented shape, missing/duplicate required fields, or parse-only mode — **never counted as accepted credentials** |
| `RESULT=NETWORK_BLOCKED` | DNS/TLS/connection failed before any HTTP request reached the provider (typical inside restricted sandboxes) |
| `ATTEMPT=1/1` | Exactly one attempt per provider (hard cap — no retries, no swaps) |
| `STOP=rate-limit-or-lockout-signal` | HTTP 419/423/425/429 or rate-limit/lockout body text — the whole run stops immediately |
| `REDACTION_TEST=PASS` | Built-in self-check: no input value (or base64 form) appears in the output. On failure the script prints **only** the fixed message `REDACTION_TEST=FAIL` and exits 3 — the contaminated output is never shown |

Exit codes: `0` completed · `2` usage/parse error · `3` redaction self-test failure.

## Safety properties (built into the script)

- **Fixed official sandbox endpoints only** (`sandbox.monnify.com` auth login; `sandbox.dojah.io`
  documented non-mutating GET) — no input influences any URL.
- **Verified TLS, redirects disabled** (certificate validation stays on; any redirect → inconclusive).
- **Documented, non-mutating requests only**: Monnify `POST /api/v1/auth/login` (authentication);
  Dojah `GET /api/v1/messaging/otp/validate` with an unknown reference (authentication — it sends
  no OTP, creates nothing, verifies no identity).
- **No identity verification, transfers, account creation, or chargeable calls.**
- **Exactly one attempt per provider** (labelled roles as listed; no credential swapping),
  immediate stop on rate-limit/lockout signals.
- **No echo/proxy/third-party service** — requests go only to the two fixed provider hosts.
- Values, fragments, encoded credentials, tokens, and raw response bodies are **never printed**;
  a redaction self-test fails the run if any would appear.

## After you paste the output

- Only `PASS` mappings (identified by provider + original line number) are installed through
  the existing presence-only installer on my side, from the original attachment.
- The temporary workspace copy is deleted after successful installation (this does not delete
  your conversation attachment).
- Nothing is installed for `REJECTED` / `INCONCLUSIVE` / `UNVERIFIED_AMBIGUOUS` lines; the
  contract-code/account-number ambiguity stays unverified unless authentication establishes it.
- Provider-call flags remain closed; no provider is activated. Waiting for your separate
  sandbox-test authorization afterwards.
