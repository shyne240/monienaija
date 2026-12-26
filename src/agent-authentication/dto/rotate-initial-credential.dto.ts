import { IsString, Length } from 'class-validator';

import { IsAcceptableSignInCredential, IsAgentPasscode } from '../credential-format';

/**
 * Mandatory first-login rotation of a workforce-issued temporary credential.
 *
 * `currentPassword` accepts any credential the platform has issued — including the 16-character
 * base64url temporary credential — so the Agent can prove possession of whatever they were given.
 *
 * `newPasscode` is STRICT: exactly six numeric digits. This is where the owner-approved contract
 * becomes authoritative, enforced server-side in the request pipeline rather than merely limited
 * by the mobile keyboard.
 *
 * NOTE ON THE FIELD NAME: this was `newPassword` (an 8–128 character free-text secret). It is
 * renamed to `newPasscode` because its rule changed completely — six digits is not a password.
 * The rename is intentional and the endpoint is versioned by behaviour: an old client sending
 * `newPassword` now fails validation loudly instead of silently setting a weak or wrong-shaped
 * secret, which is the safe direction to fail.
 */
export class RotateInitialCredentialDto {
  /** The agent number, the agent's confirmed phone number, or the internal id. */
  @IsString()
  @Length(6, 64)
  agentId!: string;

  @IsString()
  @IsAcceptableSignInCredential()
  currentPassword!: string;

  @IsString()
  @IsAgentPasscode()
  newPasscode!: string;
}
