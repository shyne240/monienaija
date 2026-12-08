# Slice 1 — one commercial queue for fees, commissions and rewards

Evidence for the first checker-side slice of the approved commercial design. Its job is to answer
one question: **can a single checker, at one card, review a rule change, approve it, and then apply
it — without meeting a second surface that disagrees, and without ever being offered an action the
server will refuse?**

Everything below was captured in real Chromium against the built Admin Web bundle, driving the
running Nest service and a disposable PostgreSQL database (`slice1_queue`, installed by the normal
migration chain — 185 migrations).

```
bundle under test   built from this branch with ADMIN_WEB_API_BASE_URL=/api/v1
service             scripts/tier1-admin-web-server.cjs (real AppModule, real HTTP)
database            slice1_queue (disposable, created for this run)
driver              scripts/slice1-single-commercial-queue-verify.cjs
result              slice1-result.json   (8 checks, 8 pass, 0 open)
```

## What changed, in staff terms

The Approvals page used to be four surfaces stacked on one screen, none of which was presented as
*the* place to decide a commercial rule change. A checker had to work out, before deciding
anything, which of them was authoritative.

| | Before | After |
|---|---|---|
| Page title | "Privileged Approvals (Maker-Checker)" — names the mechanism | "Approvals" — names the job |
| Competing surfaces | commercial queue, funding workspace, evaluation inbox, generic checker, all co-equal | commercial queue is the page; the rest are labelled routes beneath it |
| API paths quoted on screen | 3 banners quoting `GET /internal/...`, `POST /internal/...` | none |
| Card state | "Awaiting review · proposal v2" (a version, not a state) | "Awaiting checker" / "Approved · not yet applied" / "Expired" |
| Deadline | not shown at all | always shown, with time left, and coloured when it is nearly up |
| Who acts next | unstated | "The checker acts next" / "An executor acts next" / "The maker must resubmit" |
| Apply after approval | a different surface; the card that was approved offered nothing | the same card, once the server has recorded the approval |
| Expired proposals | invisible under the default filter | stay in the queue with a next step, and no action |
| Duplicate commercial decision | the same proposal counted in the evaluation inbox too | evaluation inbox is scoped to non-commercial actions only |

## The steps that used to confuse staff

Each pair below is the *same proposal* at the *same moment*, rendered by the pre-change bundle and
then by this branch.

### 1. Reading a proposal that is waiting for a decision

| Before | After |
|---|---|
| `before/before-03-card-awaiting-review.png` | `shots/01-card-awaiting-checker.png` |

Before: the card leads with an internal action name ("Create fee rule"), labels itself
"Awaiting review · proposal v2", shows no deadline, never says who is being waited on, and puts a
free-text comment box in front of the decision. A checker cannot tell from the card whether the
thing expires, or whether they are even the person expected to act.

After: "Fee change · proposal v1", state pill "Awaiting checker", what changes, "The checker acts
next / Approve or reject this change", the two authorised controls, and "Expires in 14 min · 06:20 PM".

### 2. The second surface counting the same proposal

| Before | After |
|---|---|
| `before/before-04-duplicate-evaluation-surface.png` | `shots/06-evaluation-inbox-no-commercial.png` |

Before: the evaluation inbox showed the same fee proposal as "Awaiting decision (1)" and offered
"Review fee proposal" — a second, differently-worded path to the same record, with no statement of
which one was authoritative.

After: the inbox reads "Awaiting decision (0) … All visible (0)" and names no commercial proposal.
It keeps every privileged action that is *not* a commercial rule change (ledger reversals,
governance and funding records), which is why it was scoped rather than deleted.

### 3. The page itself

| Before | After |
|---|---|
| `before/before-01-approvals-landing.png` | `shots/01-awaiting-checker.png` |
| `before/before-02-approvals-full-page.png` | `shots/07-other-routes.png` |

Before (measured, `before/before-facts.json`): 4 co-equal surfaces, 3 API-quoting banners, page
height 3,134 px before the first proposal card was reached, and no statement of what the page
decides.

After: one queue, no API paths in prose, page height 2,673 px with the first card at 497 px, and an
explicit "What this page decides" boundary note.

### 4. Expiry

| Before | After |
|---|---|
| not visible — `expiredCardVisibleByDefault: false` | `shots/05-card-expired.png` |

Before, the default lens was `REQUESTED`, so a proposal whose deadline had passed was simply absent
from the queue. A checker saw nothing at all; the record had not gone away, it had stopped being
shown. Measured on the pre-change bundle: the status filter held `REQUESTED` and no expired card
was rendered.

After: the default lens is **Open — awaiting checker, apply, or expired**. A lapsed proposal stays
on screen as "Expired", states "Expired 12/8/2026, 6:21:02 PM · the server refuses late decisions and
late apps", names the next step ("The maker must resubmit / Submit a new proposal from Commercial
Rule Registries") and offers **no** Approve or Apply control.

## What was verified, check by check

From `slice1-result.json` — 8 of 8 pass, no open items.

| id | check | result |
|---|---|---|
| Q1 | One card per commercial proposal, naming what changes, state, deadline, next actor, and offering Approve **only** (Apply must not co-exist with Approve) | pass |
| Q2 | The commercial queue is the page; funding, governance and known-reference remain routable; no API paths quoted | pass |
| Q3 | **Fee**: submitted → approved → applied on one card | pass |
| Q4 | **Commission**: submitted → approved → applied on one card | pass |
| Q5 | **Reward**: submitted → approved → applied on one card | pass |
| Q6 | Expired proposal: shown, explained, refused by the server, record not approved or consumed, no rule created | pass |
| Q7 | Refused approval (maker deciding its own proposal; checker approving a stale version): card stays awaiting a checker, record unchanged, no rule created | pass |
| Q8 | Funding, notification governance and recovery remain reachable for `FINANCE_CONTROLLER` | pass |

For each of Q3–Q5 the sub-assertions were: the same card persisted across the approval, the Approve
control disappeared, the Apply control appeared **enabled**, a confirmation was shown, the service
recorded the approval as `CONSUMED` with a `consumed_at`, and exactly one rule row exists with the
rule id the service reported.

## The rules that were deliberately held constant

- **Expiry policy unchanged** — the 15-minute default and the server's own refusal are untouched.
  The UI only stops *offering* an action the server would refuse; it never decides the deadline.
- **Independent approval and Apply remain two steps.** They are never co-rendered: Approve/Reject
  exist only while a proposal is awaiting a checker; Apply exists only after the server has recorded
  the approval, and it is a separate request.
- **Maker ≠ checker.** A proposal the viewer made cannot be approved from this card.
- **MFA, scopes and the checker role** are unchanged; the card is rendered only for sessions that
  already qualified for the queue.
- **Immediate and peer-session refresh** is preserved: the inbox re-reads after this session's own
  decisions, and continues to poll while open.

## Not in this slice

Maker-side tracking of a proposal, and the saved-rule history links, are deferred to the next slice
by agreement. The "Applied fee rules" route that already existed is untouched.

## Reproducing

```bash
# disposable database
createdb slice1_queue
DB_NAME=slice1_queue AUDIT_RETENTION_SECONDS=220752000 OUTBOX_RETENTION_SECONDS=220752000 \
  METRICS_RETENTION_SECONDS=31536000 npm run migration:run:compiled

# service + built bundle
(cd apps/admin-web && ADMIN_WEB_API_BASE_URL=/api/v1 npx vite build --outDir /tmp/slice1/dist)
DB_NAME=slice1_queue AUDIT_RETENTION_SECONDS=220752000 OUTBOX_RETENTION_SECONDS=220752000 \
  METRICS_RETENTION_SECONDS=31536000 T1_API_PORT=4880 T1_PREVIEW_PORT=4881 \
  node scripts/tier1-admin-web-server.cjs /tmp/slice1/dist

# the walk
SLICE1_DB=slice1_queue SLICE1_BASE=http://127.0.0.1:4881 SLICE1_API=http://127.0.0.1:4880 \
  node scripts/slice1-single-commercial-queue-verify.cjs
```

The driver writes only what the walk needs: three disposable accounts (a maker and two independent
checkers), the proposals themselves through the real governed write path, and one deadline moved
into the past so that the clock can pass inside a single run. Every checker action — Approve and
Apply — is taken in the browser.
