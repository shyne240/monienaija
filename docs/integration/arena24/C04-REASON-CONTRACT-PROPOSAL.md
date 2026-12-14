# C04 — Backend contract proposal: persisted profile-change reason

**Status:** proposal only. Nothing in code has been changed for this. Dependency stays OPEN until approved.

## Separation
| Part | State |
|---|---|
| Review composition (Before/after table, "Effect of this action" aside, Save/Cancel) | Implemented inside Personal information & contact (C03/C04 partial). |
| Standalone `Review customer profile changes` route | Not created. Needs a route decision; independently supportable. |
| Server-persisted **Reason** | Missing contract. Not implemented; no input is shown as persisted. |

## Evidence of the gap
- `src/customer/dto/update-profile.dto.ts` `UpdateProfileDto` fields: displayName, legalName, firstName, middleName, lastName, dateOfBirth, nationality. **No reason field.**
- `PATCH /customers/:id/profile` (controller `updateProfile`) forwards `{...dto, actor}` only. A UI Reason input would be silently dropped.

## Proposed contract (for approval)
1. Add optional `changeReason` to `UpdateProfileDto`: string, trimmed, 1–500 chars, `@ValidateIf(v => v !== undefined)`, required only if a policy later requires it.
2. Persist it only in the profile audit event (`CUSTOMER_PROFILE_UPDATED` metadata, `reason` key). Do not store it on the customer row, so no schema migration.
3. Echo it back in the profile response as `lastChangeReason` (nullable) so the reopened record can show it.
4. Frontend: show the Reason input on the review step only when the response contract declares support (feature from the response, not inferred). Until then the input is absent, and the review states "No reason is recorded for this change".

## Not proposed
- No capability grant, no policy change, no field on `CustomerProfile` without approval.

## Acceptance once approved
- Jest: DTO rejects >500 chars; audit metadata contains reason; response echoes it.
- Live (disposable): save with reason → reopen → reason shown; audit row contains it.
