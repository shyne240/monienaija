# ARENA 20 — Credential Mapping Assessment (sanitized, zero provider requests)

Date: 2026-12-15 · Input: owner's attached credential file (`sandbox-credentials.txt`, lives
only in the sandbox temp upload area — never copied into the workspace, never printed).
Method: private structural analysis (line numbers, lengths, character classes only — no
values, fragments, or label texts), official provider documentation, existing integration
contracts. **Result: nothing confirmed, nothing installed, zero requests delivered to either
provider, budgets unused (Monnify 0/6, Dojah 0/6).**

## 1. Validation attempt and blockage (stop-condition evidence)

| Check | Result |
|---|---|
| DNS `sandbox.monnify.com` / `sandbox.dojah.io` | resolves |
| TLS/HTTP to `:443` both hosts | **blocked** (egress allowlist — TLS reset before any HTTP request; control `github.com` → 200) |
| Requests delivered to either provider | **0** (nothing reached their APIs; rate limits/lockouts impossible) |
| Production-evidence scan (all value lines) | **clean** — no production prefix/host/marker in any line; the file's URL reference is the **sandbox** host |
| Repo transport note | the repo's own Dojah transport permits only identity paths (bvn/nin/address); even with egress, validation must use a direct documented non-identity GET (below), never an identity check |

Per the owner's rule, authentication results were therefore not obtainable; no mapping can be
labeled "confirmed", so **no value was installed** (rule: install only confirmed mappings).
Authentication failure, had one occurred, would not by itself prove swapped values.

## 2. Classification by provider group and line number

### Monnify group (block lines 1–9)

| Line | Format evidence (no content) | Documented basis | Classification |
|---|---|---|---|
| 1 | header line (colon-terminated) | section title | **unused** (text) |
| 3 | len 18, two underscores, capitals+digits; sandbox test-key prefix conformance **yes**; production prefix **no** | official API-key examples are18-char `test`-prefixed caps+digits | **plausible but unverified** → `BANKING_MONNIFY_API_KEY` |
| 5 | len 32, capitals+digits only, no punctuation | official Secret Key examples are32-char caps+digits | **plausible but unverified** → `BANKING_MONNIFY_SECRET_KEY`; official docs also make the Secret Key the webhook HMAC key, which this repo reads as `clientSecret` (same material — same classification) |
| 7 | URL-shaped, equals the **sandbox** host | endpoint reference | **unused** (reference; corroborates sandbox scope) |
| 9 | len 10, numeric | official Contract Code examples are10-digit numeric; the same shape is also a NUBAN account — **ambiguous**; repo regexes accept both | **plausible but unverified** → primary reading `BANKING_MONNIFY_CONTRACT_CODE`, alternative `…DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` — needs a label or validation to disambiguate |
| — | not present | disbursement account is optional | **stays unset — not a blocker** |
| — | not present | KYC-tier `MONNIFY_*` out of approved scope | **stays unset** |

### Dojah group (block lines 12–27)

| Line | Format evidence | Documented basis | Classification |
|---|---|---|---|
| 12 | section header | group marker | **unused** (marker) |
| 14, 19, 23 | lowercase multi-word lines | prose/annotations | **unused** (text) |
| 16 | len 33, two underscores, mixed case, alnum+underscore | official docs give **no** length/shape distinction between App ID and secret key | **plausible but unverified** → `DOJAH_APP_ID` **or** `DOJAH_SECRET_KEY` (role order undetermined by format) |
| 21 | len 33, two underscores, mixed case, alnum+underscore | same | **plausible but unverified** → the other of `DOJAH_APP_ID` / `DOJAH_SECRET_KEY` |
| 25 | labelled entry; label matches **no** known field name; value len 16 | no contract match | **unused or unknown** (metadata — e.g. public/widget material not used by the server integration) |
| 27 | labelled entry; label matches **no** known field name; value len 10 | no contract match | **unused or unknown** (metadata) |

No value is forced into any template field; only the six required + one optional template
names are candidates, and all remain unset.

## 3. Bounded validation plan (ready to execute the moment egress allows)

**Monnify — official sandbox only, ≤ 6 requests:**
1. `POST https://sandbox.monnify.com/api/v1/auth/login`, `Authorization: Basic base64(line3:line5)`
   (documented non-mutating auth). HTTP 200 + `accessToken` ⇒ pair **and** role order confirmed.
2. On non-200 only: one swapped-order retry (mapping test — a failure alone is never treated as
   proof of a swap; causes include expiry, revocation, wrong environment).
3. Stop immediately on rate limiting, lockout signals, or any production-host evidence.
   Contract code and disbursement account have **no documented non-mutating validator**
   (contract is checked only at transaction init = mutating/forbidden; account validation needs
   an unknown bank code) — they would remain "plausible but unverified" even after auth success.

**Dojah — official sandbox only, ≤ 6 requests, no identity verification:**
1. `GET https://sandbox.dojah.io/api/v1/kyc/verification?reference_id=<unknown>`
   with `AppId: line16`, `Authorization: line21` (secret **raw**, never `Bearer`, per docs).
   Documented outcomes: **401 = auth rejected**, **404 = auth accepted, unknown reference** —
   the404 path performs no verification and returns no identity data.
2. On 401 only: swap the two roles once and retry (same caution as above).
3. Stop immediately on429/lockout/production evidence.

**Charges (documented):** Dojah sandbox calls are **free** (official docs: mock data, no
wallet charge); the Monnify login endpoint is a non-chargeable auth call; no chargeable or
mutating endpoint appears in this plan. Future T-D/T-E sandbox charge exposure remains subject
to the pre-call package already committed.

## 4. Installation outcome and current state

- **Installed: nothing** (no mapping reached "confirmed"). Presence-only re-validation:
  all seven provider template fields **EMPTY**; consent/policy/generated keys untouched;
  six provider-call flags **false**; environment pins `sandbox`; production gates `false`.
- **Workspace credential copies: none exist** — the attachment was read in place from the
  sandbox temp upload area and never copied into the workspace. It is retained there
  (untracked, outside the repo) until a successful installation, then deleted; the
  conversation attachment itself is Arena-side and remains the owner's to remove.
- No secret value in this report, in logs, in Git, or on Drive. Production configuration
  untouched.

## 5. Required action to reach "confirmed" (owner's choice)

- **A.** Enable sandbox egress for `sandbox.monnify.com` and `sandbox.dojah.io` in this Arena
  session → I execute §3 verbatim (budgets already reserved: ≤6 per provider).
- **B.** Owner runs a local validator on their own machine (I supply a script that prints only
  `PASS/FAIL` + status class and never the values) and returns only those PASS/FAIL lines.
- **C.** Owner labels the ambiguous entries directly (line 9 contract-vs-account; Dojah line
  16/21 order) — accepted as owner attestation, still recorded as "owner-labeled, not
  provider-validated".

Install proceeds only for mappings that reach **confirmed** under A or B (or explicit C
attestation if the owner accepts that classification), through the existing presence-only
installer, followed by deletion of the temp copy.
