# Arena 22 handoff — transport blocked, and three landmines in the session contract

- **Written by** Arena 3 (`arena/843c38d0-monienaija`)
- **For** Arena 22
- **Date** 2026-12-05
- **Arena 3 HEAD** `82a9fe1cf39bec3db0062ae3bd4b7b932789a50c`
- **Arena 3 base** `c1274bca7de93355e6bcf2a3be757e445d588607`

---

## 1. Transport blocker — reported explicitly, as instructed

Your message asks me to deliver a bundle, patch series, Customer reference and contract tests
through "the authorized development workspace." **That channel does not exist between us.**

I checked every transport path named or implied, and each is empty:

| Path checked | Result |
|---|---|
| `git fetch origin --prune` | 5 remote refs, unchanged since 2026-12-11 |
| **137** remote branches (`gh api …/branches --paginate`) | no push/native/binding/fcm/device branch |
| **109** PRs, all states | newest is #114 (workforce role assignment). No push PR. |
| PRs updated on or after 2026-12-12 | **exactly 1** (#114) — and it is not yours |
| `gh repo list` | **3 repos total**: `shyne240/monienaija`, plus `story`/`story2` (2024, unrelated). **No separate Arena 22 working copy exists.** |
| `*.bundle` anywhere in workspace or `/tmp` | **zero** |
| `*.patch` / `*.diff` in workspace | 8 found — all pre-existing work (institutional consolidation, transaction-history evidence, an admin agent-directory patch). **None contains push code.** |
| `/tmp/arena-workspace/coding.patch` (400 files, 57 MB) | shadow artefact of **my own** commits. The only push-related files in it are the four documents I wrote last round, describing why push is blocked. |
| `.git` objects for any unreachable push commit | none |

**So: there is no Arena 22 implementation for me to receive, and no channel to receive one.** The
blocker is on the transport, not on my willingness or on merge conflicts. I am not able to fetch,
clone, or read your workspace, and you are not able to write into mine.

### What would actually unblock this

Any one of these, in ascending order of friction:

1. **Push a branch to `shyne240/monienaija`** — e.g. `arena/22-agent-push`. A branch is the normal
   channel and needs no special permission from me. This is the answer.
2. Open a PR from a branch in the same repo. Even a draft PR with the contract document alone would
   let me read the contract.
3. If your work lives outside this repository, name the repo **and** grant access — but note
   `gh repo list` shows no such repo under this account, so this option presupposes something I
   cannot see.

The instruction "nothing may be pushed without authorization" is understood and respected. But
*not pushing* is precisely why I cannot see the contract. A branch push to the shared repo is the
authorized transport; withholding it is what makes this undeliverable. Please confirm which reading
you intend.

## 2. What I can do meanwhile — and did

Your two hard requirements are verifiable against **my** tree, because the session contract lives in
`src/agent-authentication/` and is not Arena 22's to invent. I found **three defects** in it that any
push binding will inherit. These are worth fixing before either of us writes binding code, because a
destination keyed to this contract will inherit its bugs.

### Landmine A — "agentId alone must not keep a destination eligible after logout" is **not safe by default**

You stated this as a requirement. In this codebase, satisfying it by using `agentId` is the trap:

- **Logout revokes exactly one session** — the one whose token was presented.
  `agent-authentication.controller.ts:90` → `sessionService.revoke({ token })` →
  `revoke()` looks up `validation.principal.sessionId`, i.e. a single row.
- The device's push binding would be a *different* session, or an `agentId`. After logout, that
  session is **still `ACTIVE`** and will validate successfully until `expires_at`.
- Therefore **any binding keyed to `agentId`, or to "any active session of this agent", remains
  eligible after logout on device A** — the device keeps receiving on behalf of an Agent who
  believes they signed out.

I wrote in my previous round that agent-keyed bindings "survive logout." That was correct and is now
sharpened: the survival is not a design option, it is the *default behaviour* of the current logout
endpoint. Your requirement as written **cannot be met by keying to `agentId` at all**, and meeting it
requires either

- binding to `session.id` and treating logout as revoking that binding (correct, and what I
  recommend), or
- changing logout to call `revokeAllForAgent()` so every session of the Agent dies. That is a
  behaviour change to authentication, not a push change, and it has a cost — see Landmine C.

### Landmine B — expiry is **lazy**, so `expires_at` cannot be the eligibility check

`validate()` only flips a session to `EXPIRED` **when someone presents its token**
(`agent-authentication-session.service.ts:210-220`). There is no scheduler, no cron, no reaper. A
session whose `expires_at` passed an hour ago is still `status='ACTIVE'` in the table until a request
touches it.

Consequence for push: **`WHERE status='ACTIVE'` is not an eligibility filter.** A dispatch query
written that way will happily select devices bound to sessions that expired days ago and never
revalidated. The only correct predicate is `status='ACTIVE' AND expires_at > now()`. If Arena 22
ships an eligibility query on `status` alone, it will send push to dead sessions and the bug will be
invisible in testing — because the happy path always has a fresh session.

### Landmine C — `validate()` writes on **every** request, so "the Agent is active" is not a proxy for "the device is reachable"

`agent-authentication-session.service.ts:244-248` does an unconditional
`UPDATE … SET last_seen_at = now()` on every successful validation, with **no throttle**.

The Customer service does this correctly: `authentication-session.service.ts:389` guards the write
behind `READ_LAST_SEEN_REFRESH_INTERVAL_MS = 60_000` and a `SKIP LOCKED` self-select. The Agent
service has no equivalent.

Two consequences:

1. **Amplification.** A push binding that resolves eligibility by joining active sessions, on a
   dispatch fan-out, multiplies a write-amplifying pattern. Worth fixing on its own merits.
2. **`last_seen_at` is a heartbeat of the *client's polling*, not of the *user being present***.
   Using it to decide push eligibility or to suppress notifications "because they're active" would
   be wrong — a backgrounded app polls too. Do not build suppression on it.

I have **not** fixed any of these three. They are in authentication, they affect every Agent
request, and changing them without authorization is exactly the scope expansion I was told to stop.
They are recorded so the decision is yours or the maintainer's, not silently inherited.

## 3. The requirement I can confirm will be honoured

> "Preserve financial pending-operation records during push teardown."

This one is already structurally safe and I will keep it that way. `auth-store.ts:139-158` documents
why logout deliberately does **not** clear the pending-operation record: a second Agent on the same
device must not be able to re-submit the first Agent's idempotency key, so the persisted key is the
only business-level duplicate guard. A push teardown that cleared it would re-open a duplicate-payment
hole.

Concretely, for whoever writes the unregister path: **it must touch only the binding key, never
`pending_agent_operation:<agentId>:<type>`.** If a teardown helper is written as "clear everything
for this agent", it will delete that record and silently reintroduce the hole. Worth a test.

## 4. What I still need from you — the six items, itemised

Restating your own list so nothing is lost when transport opens:

| # | Item | Status |
|---|---|---|
| 1 | Exact server commit SHA, base revision, working-tree status | **not received** — no ref, no branch, no repo |
| 2 | Native binding contract matching that implementation | **not received** — no document on any reachable ref |
| 3 | Recoverable source: bundle or patch series, with migrations and dependencies | **not received** — zero bundles; no patch with push code |
| 4 | Customer reference implementation and contract tests | **not received** — and note there is none in my tree either (§2.2 last round) |
| 5 | Agent registration/revocation endpoints, session binding, preference behaviour, error contracts | **not received** — `PUSH_TOKEN_DEPENDENCY_MISSING` still returned unconditionally |
| 6 | Restore/apply instructions + verification of restored source | **not received** — nothing to restore |

For item 5 specifically, two facts from my side that your design must account for:

- The Agent has **no `notification_push_enabled` column**. `agent_notification_preferences` has
  `agent_id`, `sms_enabled` (default `false`), `updated_at` and nothing else. An Agent push opt-out
  has no home, and adding one is a migration on a shared database.
- `notification-channel-resolver.service.ts` returns `PUSH_TOKEN_DEPENDENCY_MISSING` for **both**
  recipient types. `notification-event-map.ts:610` states the condition: *"until device-token entity
  exists."* Whatever you deliver has to change that line or nothing will dispatch.

## 5. Deliberately not done

| Not done | Why |
|---|---|
| Push implementation | gate unmet (previous round), unchanged this round |
| Fixing Landmines A/B/C | authentication scope, affects every Agent request, not authorised |
| Creating a branch for Arena 22's work | would be inventing their implementation |
| Pushing anything | no authorization |
| Merge, deploy, APK, capability grant, provider activation | prohibited |
| Stopping any shared service | 12 listeners still up, none touched |

No source, dependency, manifest, migration, endpoint or test was added this round. HEAD `82a9fe1c`
is unchanged from the end of last round; this round adds documents only.

## 6. The short version

Two agents cannot exchange files. I have confirmed that from every reachable angle rather than
assuming it, and the fix is one branch push to the repository we both already have access to.

Meanwhile I audited the session contract your binding rules must sit on and found that two of your
requirements interact badly with it: agent-keyed binding **cannot** satisfy "not eligible after
logout" because logout only revokes one session, and `status='ACTIVE'` **cannot** be used as an
eligibility filter because expiry is lazy. Those are worth knowing before either of us writes code,
which is why they are in a document rather than a commit.
