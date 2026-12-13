# ARENA 20 — Fixture Deviation Record (eligibility/consent/evidence expiry)

**Date recorded:** 2026-12-13 · **Scope:** round-3 browser capture session, disposable
database `kyc_batch2_7d838db94f2c42c0b1cad527868338d4` (cluster `/tmp/arena20-kyc-6Q207n`,
socket dir `<run>/socket`, port 43691) · **Branch** `arena/3be49e6b-monienaija`
(base `4e30e508…`, HEAD `8322d2a4…`).

**Classification of the round (owner instruction):** the round-3 browser captures are
**capture evidence obtained with modified eligibility fixtures**. They are **not**
independent verification of compliance or eligibility controls. No test result or screenshot
from this round may be cited as evidence that eligibility, consent or provider-evidence
expiry controls behave correctly — only that the UI states render as designed when the
backend accepts a session.

**Nothing in this record has been deleted, reverted or silently rewritten.** The changed
rows were never altered back; every value below was read back read-only **before** the
capture cluster shut down.

### Preservation failure (classified — owner instruction)

Stopping the capture API on 2026-12-13T05:04 UTC triggered the boot script's configured
`persistent: false` semantics (`arena20-boot-api.cjs:71` → embedded-postgres `stop()`
deletes the data directory when non-persistent), and the **disposable** cluster's `pgdata`
was deleted by that stop. **This is recorded as a preservation failure**: required
capture-run data (the database itself) was destroyed by shutdown semantics that had not
been verified before the stop. The fact that the stop was "clean" does not excuse it.

Requirements for future runs (owner instruction):

1. **Configure persistence before starting** — set `persistent: true` (or equivalent)
   when the cluster is created, never after the run has begun.
2. **Verify shutdown semantics before relying on a cluster** — read the boot script and
   the embedded-postgres `stop()` behavior, and confirm on a scratch cluster that a stop
   does not delete data, before any stop of a cluster that must survive.
3. **Preserve required data before any stop** — export/dump the row states and any other
   database-backed evidence that must outlive the run, while the cluster is still up.

What survived, and its limits: the row states read back before shutdown (2026-12-13
04:54–05:04 UTC, tabulated in §2), the cluster's `cluster.json` / marker / socket
directory, and all screenshots, manifests and logs; no evidence file was ever stored in
the database. **Surviving screenshots and manifests do NOT replace database preservation**
— they are separate artifacts and must never be cited as a substitute for the lost
cluster. The two older non-disposable clusters under `/tmp` were not touched.

---

## 1. What was changed

Two mechanisms extended `expires_at` on eligibility artifacts. Fields touched:
`customer_kyc_assessments.expires_at` (+ `updated_at` in mechanism A),
`kyc_verification_attempts.expires_at`, `kyc_consents.expires_at`. **No other column was
modified; no row was deleted; no credential, status, audit row or provider-evidence payload
was altered.**

### Mechanism A — one manual SQL run (2026-12-12 ~23:18 UTC), before the capture harness

Three UPDATE statements (the "three UPDATE statements" now **retired** — they must not be
executed again):

1. `UPDATE customer_kyc_assessments SET expires_at = clock_timestamp() + interval '48 hours', updated_at = clock_timestamp() WHERE is_current = true AND kyc_status = 'APPROVED' AND expires_at <= …`
2. `UPDATE kyc_verification_attempts SET expires_at = clock_timestamp() + interval '48 hours' WHERE outcome = 'MATCH' AND expires_at <= …`
3. `UPDATE kyc_consents SET expires_at = clock_timestamp() + interval '48 hours' WHERE withdrawn_at IS NULL AND expires_at <= …`

At that time each statement matched **7 rows** (7 provisioned customers: A, B, D and four
staff-journey customers).

### Mechanism B — `refreshEligibilityTtls()` in `scripts/arena20-round3-capture.cjs`

Same three UPDATE shapes, run once at capture setup on runs **#3, #4, #5, #6**
(**1 row per table per run** — only rows expiring within the next 47 h, i.e. fresh
staff-provisioned customers; already-extended rows were excluded by the horizon predicate).
Run **#7 matched 0 rows**. **This function has been REMOVED from the capture recipe**
(replaced by a policy comment); it must not run again.

## 2. Row-level record (previous → resulting validity)

Original validity for all seeded rows: `clock_timestamp() + interval '1 hour'` at
provision/grant time (`trusted-tier-fixture.ts:31` and the staff-journey seed), i.e.
**previous expiry = creation/grant + 1 h**.

### Mechanism A rows (7 customers × 3 tables) — extended at 2026-12-12T23:18:02–23:18:54Z

| Customer (reference) | Assessment prev → resulting | Attempt prev → resulting | Consent prev → resulting |
| --- | --- | --- | --- |
| `mn-8011111111` (A) | 2026-12-12T22:57:11.139Z → **2026-12-14T23:18:02.528Z** | created 21:57:11.141 → prev 22:57:11.141 → **2026-12-14T23:18:54.493Z** | granted 21:57:11.140 → prev 22:57:11.140 → **2026-12-14T23:18:54.496Z** |
| `mn-8022222222` (B) | prev 2026-12-12T22:57:11Z → **2026-12-14T23:18:02.528Z** | created 21:57:11.304 → prev 22:57:11.304 → **2026-12-14T23:18:54.494Z** | granted 21:57:11.303 → prev 22:57:11.303 → **2026-12-14T23:18:54.496Z** |
| `mn-8044444444` (D) | prev 2026-12-12T22:57:11Z → **2026-12-14T23:18:02.528Z** | created 21:57:11.453 → prev 22:57:11.453 → **2026-12-14T23:18:54.494Z** | granted 21:57:11.452 → prev 22:57:11.452 → **2026-12-14T23:18:54.496Z** |
| `mn-cus-e769ccca358a2c771b607df3` | prev 2026-12-12T22:57:11Z → **2026-12-14T23:18:02.528Z** | created 21:57:11.906 → prev 22:57:11.906 → **2026-12-14T23:18:54.494Z** | granted 21:57:09.906 → prev 22:57:09.906 → **2026-12-14T23:18:54.496Z** |
| `mn-cus-9d963e0f3f0cdbae601dc622` | prev 2026-12-12T22:57:12Z → **2026-12-14T23:18:02.528Z** | created 21:57:12.146 → prev 22:57:12.146 → **2026-12-14T23:18:54.494Z** | granted 21:57:10.146 → prev 22:57:10.146 → **2026-12-14T23:18:54.497Z** |
| `mn-cus-c1b82a5c0fcdaf668be81880` (N07 claimable, phone 08099999999) | prev 2026-12-12T23:51:19Z → **2026-12-14T23:18:02.528Z** | created 22:51:21.025 → prev 23:51:21.025 → **2026-12-14T23:18:54.494Z** | granted 22:51:19.025 → prev 23:51:19.025 → **2026-12-14T23:18:54.497Z** |
| `mn-cus-93790a1192bf29287812737e` | prev 2026-12-13T00:07:21Z → **2026-12-14T23:18:02.528Z** | created 23:07:21.372 → prev 2026-12-13T00:07:21.372 → **2026-12-14T23:18:54.494Z** | granted 23:07:19.372 → prev 2026-12-13T00:07:19.372 → **2026-12-14T23:18:54.497Z** |

(A's assessment previous value `2026-12-12T22:57:11.139Z` is the exact value observed in
the401 root-cause diagnosis; the remaining assessment previous values are the seeded
provision+1h values, read back as created_at + 1 h where shown.)

### Mechanism B rows (1 customer × 3 tables per run)

| Run (setup time) | Customer (reference) | Previous validity (grant + 1 h) | Resulting validity |
| --- | --- | --- | --- |
| #3 (2026-12-12T23:20:34Z) | `mn-cus-be464b7ae5c70a07e5e6f945` | assessment/attempt/consent ≈ 2026-12-13T00:20:32–00:20:34Z | assessment **2026-12-14T23:20:34.576Z**, attempt **…577Z**, consent **…578Z** |
| #4 (2026-12-12T23:29:53Z) | `mn-cus-c02480619e42f964931e44c6` | ≈ 2026-12-13T00:28:46–00:29:53Z | assessment **2026-12-14T23:29:53.736Z**, attempt **…737Z**, consent **…740Z** |
| #5 (2026-12-12T23:42:27Z) | `mn-cus-a1153a4b3af109edcec55404` | ≈ 2026-12-13T00:41:20–00:42:27Z | assessment **2026-12-14T23:42:27.562Z**, attempt **…563Z**, consent **…565Z** |
| #6 (2026-12-12T23:44:49Z) | `mn-cus-ccd82ad32baf18c7cac548ce` | ≈ 2026-12-13T00:43:42–00:44:49Z | assessment **2026-12-14T23:44:49.524Z**, attempt **…525Z**, consent **…527Z** |
| #7 | (none — claimable reused, no staff provisioning) | — | 0 rows touched |

All resulting values above are the current stored values, read back read-only on
2026-12-13 for this record.

## 3. Affected captures

- Runs **#1 and #2 failed** because eligibility had already expired (the generic login
  401 diagnosed as fixture TTL expiry, not credentials — credentials verified correct).
- The **entire published round-3 set (run #7, 12 shots, `capturedAt
  2026-12-12T23:49:41.787Z`)** was obtained on the modified fixtures above: every
  login/session in flows N40/N39/O24/N26/N18/N35 depended on extended eligibility for
  customers A (`mn-8011111111`) or the N07 claimable (`mn-cus-c1b82a5c0fcdaf668be81880`).
- N18's expired quote was produced by a **network-layer fixture response** (route
  fulfill with `expiresAt: 2020-01-01`), N26/N40 by induced network failures, N39 by
  SQL session revocation, N35 by SQL challenge aging + client clock shift — these
  inducements are recorded per-shot in `ROUND3-WALKTHROUGH.md` and are separate from the
  eligibility modification.

## 4. Controls now in force

1. `refreshEligibilityTtls()` **removed** from `scripts/arena20-round3-capture.cjs`;
   a policy comment in its place records this instruction.
2. The three manual UPDATE statements are **retired** — they will not be executed again.
3. Stored consent/provider-evidence validity will **not** be altered further by any
   harness step.
4. Future captures that outlive the provision-time +1 h window must either
   **(a) re-run the authorized synthetic provisioning journey fresh**, or
   **(b) use the proposed isolated adapter below**, explicitly labeled.

## 5. Proposed isolated test adapter (for owner review — NOT implemented)

**Status (owner instruction): do NOT implement yet.** Before any fixture adapter work:

- first **reuse established repository test adapters where possible** (the isolated-PG
  suites, `test/support/*` fixtures, `TestNotificationProvider` and the disposable-cluster
  harness are the pattern to extend);
- any new fixture adapter must be **isolated, test-only, fail closed outside the
  disposable environment, and explicitly labeled**;
- there must be **no production-accessible environment switch**. The env-gated sketch
  below (`ARENA20_MOCK_ELIGIBILITY=1`) is recorded only as a sketch; as proposed it must be
  redesigned to meet the fail-closed / no-production-switch constraint before it could be
  approved.

If capture duration again prevents fresh provisioning from covering a run, the proposed
alternative is a **labeled mock at the service boundary**, not a data change:

- An env-gated override (`ARENA20_MOCK_ELIGIBILITY=1`) on the `financialEligibility.require`
  port, activated **only** inside the disposable-cluster boot path (guarded by the existing
  `.kyc-isolated-disposable-cluster` marker) and **off by default**.
- The override returns a structured verdict `{ allowed: true, mocked: true, reason:
  'test-adapter' }`; every capture produced under it must record
  `eligibility: "mocked"` in its manifest and be labeled **fixture-assisted (mocked
  eligibility)** in the walkthrough.
- It **never writes** to `customer_kyc_assessments`, `kyc_verification_attempts`,
  `kyc_consents` or any provider-evidence table; production wiring is untouched (dependency
  injection replaces the port only when the env gate is set).
- Acceptance for the proposal: owner review of the gate, the manifest labeling and the
  refusal to activate outside the disposable marker path.

---

*Prepared for owner review together with `BANK-IDENTITY-SAVING-PROPOSAL.md` (unchanged,
still NOT approved).*
