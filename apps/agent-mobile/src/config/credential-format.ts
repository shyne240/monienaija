/**
 * Agent credential formats — the client mirror of `src/agent-authentication/credential-format.ts`.
 *
 * Two secrets, two shapes, never interchangeable:
 *
 *   Sign-in passcode .......... 6 numeric digits
 *   Transaction PIN ........... 4 numeric digits
 *
 * The SERVER is authoritative; these helpers exist so the UI can give immediate, precise feedback
 * and raise the right keypad. Nothing here is a security boundary — every rule below is also
 * enforced in the request pipeline (`IsAgentPasscode`, `IsAgentTransactionPin`, and the permissive
 * entry validators). If the two ever disagree, the server wins and the UI shows its message.
 *
 * TWO DISTINCT RULES, DELIBERATELY NOT THE SAME:
 *
 *   Entry (`isAcceptableSignInCredential`, `isAcceptableTransactionPinEntry`)
 *     Permissive. Existing Agents hold 16-character base64url temporary credentials and legacy
 *     passwords, and may hold transaction PINs longer than four digits. Those must keep working,
 *     untouched, until the Agent deliberately replaces them.
 *
 *   Issuance (`isNewAgentPasscode`, `isNewAgentTransactionPin`)
 *     Strict. A NEW passcode is six digits; a NEW transaction PIN is four.
 *
 * Nothing here truncates, pads, coerces or resets a credential.
 */

export const AGENT_PASSCODE_LENGTH = 6;
export const AGENT_TRANSACTION_PIN_LENGTH = 4;

export const AGENT_PASSCODE_PATTERN = /^\d{6}$/;
export const AGENT_TRANSACTION_PIN_PATTERN = /^\d{4}$/;

export const LEGACY_CREDENTIAL_MAX_LENGTH = 1024;
export const LEGACY_TRANSACTION_PIN_MIN_LENGTH = 4;
export const LEGACY_TRANSACTION_PIN_MAX_LENGTH = 32;

/** True when this is a valid NEW sign-in passcode (six digits). */
export const isNewAgentPasscode = (value: string): boolean =>
  AGENT_PASSCODE_PATTERN.test(value);

/** True when this is a valid NEW transaction PIN (four digits). */
export const isNewAgentTransactionPin = (value: string): boolean =>
  AGENT_TRANSACTION_PIN_PATTERN.test(value);

/**
 * Acceptable at SIGN-IN: the six-digit passcode, or any credential the platform has already
 * issued. Deliberately permissive so sign-in never locks out an existing Agent.
 */
export const isAcceptableSignInCredential = (value: string): boolean =>
  value.length >= 1 && value.length <= LEGACY_CREDENTIAL_MAX_LENGTH;

/**
 * Acceptable when AUTHORIZING a transaction: four digits (new) or a legacy length (4–32).
 */
export const isAcceptableTransactionPinEntry = (value: string): boolean =>
  value.length >= LEGACY_TRANSACTION_PIN_MIN_LENGTH &&
  value.length <= LEGACY_TRANSACTION_PIN_MAX_LENGTH;

/** A real credential that predates the six-digit contract — will need migrating. */
export const isLegacyAgentCredential = (value: string): boolean =>
  isAcceptableSignInCredential(value) && !isNewAgentPasscode(value);

/** A transaction PIN that predates the four-digit contract — will need rotating. */
export const isLegacyAgentTransactionPin = (value: string): boolean =>
  isAcceptableTransactionPinEntry(value) && !isNewAgentTransactionPin(value);

/** True when every character is a digit, used to select the numeric keypad. */
export const isDigitsOnly = (value: string): boolean => /^\d+$/.test(value);

/**
 * Digits a user has committed so far, ignoring separators people type out of habit
 * ("482 915" → "482915"). Never returns more than `max`.
 */
export const digitsOf = (value: string, max: number): string =>
  value.replace(/\D/g, '').slice(0, max);
