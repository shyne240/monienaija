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

## Reading the output

| Field | Meaning |
|---|---|
| `RESULT=PASS` | **Documented positive success semantics only** — Monnify: HTTP 200 + `requestSuccessful` + access token present; Dojah: HTTP 200 (documented success response). A generic non-401 (incl. 422/403/404) is **never** treated as success |
| `RESULT=REJECTED` | Documented credential rejection (HTTP 401, or Monnify `requestSuccessful=false`). **Not** treated as proof values are swapped — expiry, revocation, or wrong environment are equally possible |
| `RESULT=INCONCLUSIVE` | Any non-401 without documented positive success (422 unknown reference, 403, 400, generic 404, 5xx), unparseable body, or shape-assignment failure — **never counted as accepted credentials** |
| `RESULT=NETWORK_BLOCKED` | DNS/TLS/connection failed before any HTTP request reached the provider (typical inside restricted sandboxes) |
| `RESULT=UNVERIFIED_AMBIGUOUS` | The 10-digit line: contract-code vs account-number cannot be established by authentication — stays unverified |
| `ORDER=as-listed` | The single attempt uses the labelled roles exactly as listed — **no credential swapping is ever performed** |
| `ATTEMPT=1/1` | Exactly one attempt per provider (hard cap — no retries, no swaps) |
| `STOP=rate-limit-or-lockout-signal` | HTTP 419/423/425/429 or rate-limit/lockout body text — the whole run stops immediately |
| `REDACTION_TEST=PASS` | Built-in self-check: no input value (or base64 form) appears in the output. `FAIL` exits with code 3 — do not paste that run |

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
