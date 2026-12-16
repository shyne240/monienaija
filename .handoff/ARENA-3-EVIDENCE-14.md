# Evidence — A086, A088, async failure handling, and the three money-outcome fixtures

Round following `577be36e`. All work is on `arena/843c38d0-monienaija`.

## What this document is for

Three states in the approved design can only be reached after a financial write: an uncertain
posting, an already-redeemed claim, and a session that expires mid-claim. Driving them against a
live customer was not permitted, so they were captured through a harness that renders the real
screens with canned server responses.

The risk with that approach is obvious — a harness can be made to show whatever the author wants. So
the rest of this document is about what would have to be true for these images to be trustworthy,
and how each of those things was checked. Where something is not proven, it says so.

## 1. What is substituted, and what is not

Substituted: `fetch` only. Request routing lives in `apps/agent-mobile/fixture/fixtures.ts`.

Not substituted: the screens, the reducers, the error classification, the copy, the layout, the
`ApiClient` behaviour, the auth store, the pending-operation storage. In particular the code that
produced the corrected A088 behaviour — the session purge and the pending-record preservation — is
the same code that runs in production. That is the whole point of doing it this way: the finding in
§4 was discovered *because* the real client ran, not in spite of it.

## 2. The harness fails closed — observed, not assumed

Unmatched routes are answered with a synthetic error and are never forwarded to a network.

This was checked accidentally and then deliberately. While driving the claim flow, the request
`POST /agents/me/mfa-challenges` had no canned route. The app rendered:

> Fixture harness: no canned response for POST …/mfa-challenges

and no request left the page. The route was then added and the flow completed. That failure is good
evidence: the same mistake, in a harness that forwarded unknown requests, would have become a real
call to the backend with a real credential attached.

## 3. Three labelled captures

Every image carries a burned-in orange banner naming its fixture. An image from this harness cannot
be mistaken for a live capture, and none of these is presented as a success state.

### Uncertain — fixture `claim-uncertain`

After submitting, the rendered body reads:

> The connection dropped before we got a confirmation, so it is not yet known whether this went
> through.

The payout method and the idempotency key are locked, with the reason stated on screen: locked to
protect retry safety after an interrupted or rolled-back attempt.

What matters here is the absence: the screen does not say the transfer succeeded, does not say it
failed, and does not offer a one-tap retry. An Agent reading it cannot conclude either outcome, which
is the honest state.

Artefacts: `claim-uncertain-outcome.png`, `claim-uncertain-full.png`.

### Already redeemed — fixture `claim-redeemed`

> This Cash→Cash transfer has already been redeemed, so it cannot be paid again. Do not hand over
> any cash for it. Open the transaction receipt to see the authorized redemption.

This is deliberately not phrased as a failure. The payment happened; the payroll Agent simply must
not pay it a second time. The instruction not to hand over cash is the operative sentence.

Artefact: `claim-redeemed-outcome.png`.

### Session expired — fixture `claim-session-expired`

After submitting, the app does not stay on the claim screen. The Agent lands on Sign In, which
displays:

> Your session has expired. Please log in again.

> Your last money operation was not authorized. If you were in the middle of one, sign in again and
> check its status before retrying — do not start a replacement.

The second sentence is the safeguard. A session that dies mid-payment is exactly when an Agent is
most likely to re-run the operation, and a replacement would use a new idempotency key.

Artefact: `claim-session-expired-outcome.png`.

## 4. The defect this round found and corrected

The first implementation of A088 put an expiry banner on the claim, cash-in and cash-out confirm
screens, with a `sessionExpired` state, guards, and a passing unit test.

Capture showed the Agent never sees that banner. `ApiClient` treats a bearer-expiry 401 as a
session-ending event and purges the session inside the client, before the response reaches the
screen's `onError`. The screen unmounts as the app redirects to Sign In. The banner was unreachable
in production; the test passed because it exercised `onError` in isolation and so asserted a path
production never takes.

Corrections made:

- the three banners, the `sessionExpired` state and its guard references were deleted, not left as
  dead code;
- the explanation was moved to `LoginScreen` as `login-expiry-recovery`, where the Agent arrives;
- the A088 tests were rewritten to assert real behaviour: a 401 must **not** clear the pending
  record, and an expiry message must land the Agent on Sign In;
- a second, subtler defect was pinned — `isBearerSessionExpired401Message` is an anchored
  full-match over *server* copy, so it returns `false` for the store's own sentence
  "Your session has expired. Please log in again." `LoginScreen` therefore keys its notice off its
  own copy test, and a test now holds that in place.

A green test proving an unreachable branch is the failure mode this round is most likely to repeat,
which is why it is recorded here and in handoff §15 rather than only in the commit message.

## 5. Verification actually run

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Tests | `npx jest` in `apps/agent-mobile` | **35 suites / 485 tests passing** |
| Lint | `npx eslint "apps/agent-mobile/src/**/*.{ts,tsx}"` | **9 errors / 3 files — does not pass** |

Lint detail, unchanged from `577be36e`: `BrandLoader.tsx` (5), `BrandWordmark.tsx` (3),
`config/index.ts` (1). All asset-loading and config typing; none in a request path. The 92 → 9
accounting is in `.handoff/LINT-TRIAGE.md`.

The repository-root `npx jest` was attempted and was killed by the OOM as in prior rounds. The 485
figure above is the `apps/agent-mobile` project run, which is the suite this work touches.

## 6. Not claimed

- **Native Android acceptance is open.** Every capture is the web build.
- **No CI run backs anything here.** These are local runs.
- The fixture proves the UI behaves correctly for a given server response. It does not prove the
  server returns that response. The integration suites cover that separately.
- Promise-handler hardening was applied to the four confirm-screens' `onError` paths. Untouched
  workflows remain untouched and are not claimed.
- A086 remains **partial** by decision: `GET /api/v1/customers/:id/kyc` is workforce-only, so the app
  cannot show a beneficiary's actual identity state. Enforcement is server-side and intact; only
  visibility is unavailable to this client.
