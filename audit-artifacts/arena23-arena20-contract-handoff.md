# Arena 23 → Arena 20: customer credential contract handoff

Status: handoff for coordination, not an assertion that Arena 20 has not made local changes. Arena 20 reports its local temporary-rotation screen already accepts six-digit new passcodes. The integration-branch `apps/customer-mobile/src/screens/unauthenticated/CredentialRotationScreen.tsx` still has an eight-character check; reconcile the implementations rather than copying either checkout blindly. No direct chat-to-chat delivery channel was identified. This file is available for the user to relay.

All examples use synthetic values. Do not record real secrets in logs, audit events, analytics, screenshots or support tickets. The proposed changes are not deployed.

## Temporary credential login and mandatory rotation

`POST /api/v1/customers/sessions` accepts `password` as a string of 1–1024 characters and one of `customerId`, `identifier` or `phone` (each 1–160 characters). The `customerId` field may be a UUID, customer reference or phone for this login endpoint. Example:

```json
{"identifier":"08012345678","password":"Strong-Temporary-Secret-Example-2026!"}
```

A verified temporary credential with rotation required returns HTTP 200 and no access token or session:

```json
{"rotationRequired":true,"customerId":"11111111-1111-4111-8111-111111111111"}
```

`POST /api/v1/customers/credentials/rotate` requires no bearer token. Its DTO is `src/customer-app/dto/rotate-initial-customer-credential.dto.ts`: `customerId` is the UUID returned above, `currentPassword` is an unmodified non-empty string up to 1024 characters, and `newPassword` is exactly six ASCII digits, including leading zeroes. There is no confirmation field in this backend DTO; a UI confirmation is local validation. Example:

```json
{"customerId":"11111111-1111-4111-8111-111111111111","currentPassword":"Strong-Temporary-Secret-Example-2026!","newPassword":"012345"}
```

Success HTTP 200 returns the same session shape as regular login (illustrative token and timestamps):

```json
{"accessToken":"example-token","tokenType":"Bearer","expiresAt":"2027-01-01T12:00:00.000Z","customerId":"11111111-1111-4111-8111-111111111111","sessionId":"22222222-2222-4222-8222-222222222222"}
```

Invalid current proof is HTTP 401, non-six-digit new passcode is HTTP 400, and an ordinary credential not pending first rotation is HTTP 403. Expired/locked credentials and eligibility failures do not create a session. Stale concurrent proof fails closed. Do not impose the new-passcode format on current proof; never truncate, coerce to number, trim or silently weaken it.

## Signed-in change

`POST /api/v1/customers/me/password`, bearer customer session:

```json
{"currentPassword":"Existing-Strong-Secret-Example-2026!","newPassword":"012345"}
```

`currentPassword` is a non-empty string up to 1024 characters; `newPassword` is exactly six ASCII digits and must differ. It returns HTTP 200 with, for example:

```json
{"changed":true,"passwordVersion":2}
```

Incorrect proof returns 401; invalid new input returns 400; a credential-version race can return 409 or 401. Current session is rebound to the new credential version; other sessions are revoked. Retry only after obtaining fresh current proof, not by reusing stale proof. Password version is the actual server value, not necessarily 2.

## Reconciliation and test expectations

- Affected backend paths: `src/customer-app/customer-app.controller.ts`, `src/customer-app/dto/customer-login.dto.ts`, `src/customer-app/dto/rotate-initial-customer-credential.dto.ts`; registration/recovery retain their existing six-digit contracts. Precautionary legacy mutation and admin issuance endpoints remain disabled.
- Affected integration UI path: `apps/customer-mobile/src/screens/unauthenticated/CredentialRotationScreen.tsx`; inspect Arena 20's actual local edits and resolve explicitly, including its API client and tests.
- Test long strong temporary current secret end-to-end, leading-zero passcode, missing/wrong proof, non-digit/wrong-length new passcode, pending response without token, success session shape, subsequent login, and no password/secret exposure in logs or response.
- Test concurrency: one of two simultaneous changes wins, stale proof fails without another version change; recovery token is single use; simulated history/audit/revocation failure rolls back credential and sessions, then a fresh retry succeeds.
- Do not enable issuance, manual unlock or any of the route-specific containment as part of UI reconciliation. The backend scope storage is not a functioning grant.
