import { registerDecorator } from 'class-validator';
import type { ValidationArguments, ValidationOptions } from 'class-validator';

/**
 * AUTHORITATIVE AGENT CREDENTIAL FORMATS.
 *
 * The owner-approved Agent credential contract has exactly two shapes, and they must not be
 * confused with each other:
 *
 *   Agent sign-in credential .......... SIX NUMERIC DIGITS  ("passcode")
 *   Agent transaction authorization ... FOUR NUMERIC DIGITS  ("Transaction PIN")
 *
 * The login passcode is NOT transaction authorization. They are separate secrets, stored in
 * separate tables (`agent_authentication_credentials` vs `agent_transaction_pins`), verified by
 * separate code paths, with independent lockout counters.
 *
 * ---------------------------------------------------------------------------------------------
 * WHY THIS FILE DISTINGUISHES "NEW" FROM "LEGACY" INSTEAD OF HARD-REJECTING EVERYTHING ELSE
 *
 * Existing Agents hold credentials this contract did not create, and a numeric-only field would
 * lock them out of their own accounts:
 *
 *   1. WORKFORCE-ISSUED TEMPORARY CREDENTIALS are 16-character base64url strings
 *      (`admin-agent-credentials.controller.ts` → `randomBytes(...).toString('base64url')`).
 *      That is ~96 bits of entropy, delivered out of band, and it is what every newly onboarded
 *      Agent is first given. A `^\d{6}$` sign-in field would reject it outright.
 *
 *   2. LONGER LEGACY TRANSACTION PINS: the pre-existing DTOs accepted 4–32 characters. Agents
 *      provisioned under that rule may hold PINs that are not 4 digits, and they must keep
 *      working until those Agents rotate them.
 *
 * So there are two distinct questions, and this module answers them separately:
 *
 *   ENTRY / AUTHORIZATION  (sign-in, verify, prove-the-current-secret)
 *       → permissive. Accepts the new shape AND every legacy shape, unchanged and untruncated.
 *
 *   ISSUANCE / SETTING     (set a new passcode, set a new PIN, set a new PIN after proving the old)
 *       → strict. Only the new authoritative shape is accepted.
 *
 * Nothing here truncates, converts, coerces or resets a credential. A legacy secret is verified
 * exactly as stored; it is only *replaced* when the Agent deliberately sets a new one.
 * ---------------------------------------------------------------------------------------------
 *
 * KNOWN UNRESOLVED SECURITY DECISION (reported, deliberately NOT decided here):
 * Staff-issued temporary credentials are still 16-char base64url because switching the issuance
 * channel to 6 digits drops the offline guessing space from ~96 bits to ~20 bits. That is a
 * security-posture decision for the owner, not a UI change, so this module does not silently make
 * it. Sign-in therefore accepts both shapes today. See the handoff note for the exact decision
 * needed.
 */

/** Digits required for an Agent sign-in passcode. */
export const AGENT_PASSCODE_LENGTH = 6;

/** Digits required for an Agent transaction PIN. */
export const AGENT_TRANSACTION_PIN_LENGTH = 4;

/** A newly issued / newly set Agent sign-in passcode: exactly six numeric digits. */
export const AGENT_PASSCODE_PATTERN = /^\d{6}$/;

/** A newly set Agent transaction PIN: exactly four numeric digits. */
export const AGENT_TRANSACTION_PIN_PATTERN = /^\d{4}$/;

/** Any all-digit string — used by the UI to decide when to raise a numeric keypad. */
export const DIGITS_ONLY_PATTERN = /^\d+$/;

/** Legacy sign-in credential bounds (matches the pre-existing `@Length(1, 1024)`). */
export const LEGACY_CREDENTIAL_MIN_LENGTH = 1;
export const LEGACY_CREDENTIAL_MAX_LENGTH = 1024;

/**
 * Legacy transaction PIN bounds. The lower bound is 4 because no shorter PIN was ever issuable;
 * the upper bound is 32 because that is what the pre-existing DTOs accepted.
 */
export const LEGACY_TRANSACTION_PIN_MIN_LENGTH = 4;
export const LEGACY_TRANSACTION_PIN_MAX_LENGTH = 32;

/** True when `value` is a valid NEW Agent sign-in passcode (six digits). */
export function isNewAgentPasscode(value: unknown): value is string {
  return typeof value === 'string' && AGENT_PASSCODE_PATTERN.test(value);
}

/** True when `value` is a valid NEW Agent transaction PIN (four digits). */
export function isNewAgentTransactionPin(value: unknown): value is string {
  return typeof value === 'string' && AGENT_TRANSACTION_PIN_PATTERN.test(value);
}

/**
 * True when `value` is an acceptable credential at SIGN-IN time: the new six-digit passcode, or a
 * legacy password / workforce-issued temporary credential. Never narrower than what the platform
 * has already issued, so no existing Agent is locked out by this rule.
 */
export function isAcceptableSignInCredential(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= LEGACY_CREDENTIAL_MIN_LENGTH &&
    value.length <= LEGACY_CREDENTIAL_MAX_LENGTH
  );
}

/**
 * True when `value` is an acceptable transaction PIN at AUTHORIZATION time. Four digits (new) or
 * any legacy length 4–32, so an Agent whose PIN predates this contract can still transact.
 */
export function isAcceptableTransactionPinEntry(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= LEGACY_TRANSACTION_PIN_MIN_LENGTH &&
    value.length <= LEGACY_TRANSACTION_PIN_MAX_LENGTH
  );
}

/**
 * True when `value` is a credential the Agent must migrate: a real credential that does NOT yet
 * match the six-digit passcode contract. Used to show an honest "your passcode will be upgraded"
 * notice rather than silently changing anything.
 */
export function isLegacyAgentCredential(value: unknown): value is string {
  return isAcceptableSignInCredential(value) && !isNewAgentPasscode(value);
}

/**
 * True when `value` is a transaction PIN that predates the four-digit contract and will need
 * rotation the next time the Agent changes it.
 */
export function isLegacyAgentTransactionPin(value: unknown): value is string {
  return isAcceptableTransactionPinEntry(value) && !isNewAgentTransactionPin(value);
}

// ── class-validator decorators ────────────────────────────────────────────────────────────────
// These are what make the format AUTHORITATIVE: enforcement happens in the DTO, i.e. inside the
// server's request pipeline, so a client that bypasses the mobile app's input limits is still
// rejected. Client-side limits are a convenience; these are the boundary.

/** Rejects anything that is not exactly six numeric digits. For SETTING a new passcode. */
export function IsAgentPasscode(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAgentPasscode',
      target: object.constructor,
      propertyName,
      options: {
        message: `must be exactly ${AGENT_PASSCODE_LENGTH} numeric digits`,
        ...validationOptions,
      },
      validator: {
        validate: (value: unknown) => isNewAgentPasscode(value),
        defaultMessage: (args?: ValidationArguments) =>
          `${args?.property ?? propertyName} must be exactly ${AGENT_PASSCODE_LENGTH} numeric digits`,
      },
    });
  };
}

/** Rejects anything that is not exactly four numeric digits. For SETTING a new transaction PIN. */
export function IsAgentTransactionPin(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAgentTransactionPin',
      target: object.constructor,
      propertyName,
      options: {
        message: `must be exactly ${AGENT_TRANSACTION_PIN_LENGTH} numeric digits`,
        ...validationOptions,
      },
      validator: {
        validate: (value: unknown) => isNewAgentTransactionPin(value),
        defaultMessage: (args?: ValidationArguments) =>
          `${args?.property ?? propertyName} must be exactly ${AGENT_TRANSACTION_PIN_LENGTH} numeric digits`,
      },
    });
  };
}

/** Accepts any sign-in credential the platform has ever issued (new passcode or legacy). */
export function IsAcceptableSignInCredential(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAcceptableSignInCredential',
      target: object.constructor,
      propertyName,
      options: { message: 'is not a recognised credential', ...validationOptions },
      validator: { validate: (value: unknown) => isAcceptableSignInCredential(value) },
    });
  };
}

/** Accepts a transaction PIN of the new shape OR any legacy length, for authorization only. */
export function IsAcceptableTransactionPinEntry(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAcceptableTransactionPinEntry',
      target: object.constructor,
      propertyName,
      options: { message: 'is not a valid transaction PIN', ...validationOptions },
      validator: { validate: (value: unknown) => isAcceptableTransactionPinEntry(value) },
    });
  };
}
