import { IsString, Length } from 'class-validator';

import { IsAcceptableSignInCredential } from '../credential-format';

/**
 * Agent sign-in.
 *
 * The credential field accepts BOTH shapes on purpose:
 *   - the new six-digit numeric passcode, and
 *   - every credential the platform has already issued (legacy password, or the 16-character
 *     base64url temporary credential from `admin-agent-credentials.controller.ts`).
 *
 * Entry is deliberately permissive so no existing Agent is locked out by the numeric-only
 * contract; STRICTNESS lives on issuance/rotation, not on sign-in. See `credential-format.ts`.
 *
 * The field keeps its historical name `password` because it is part of the wire contract already
 * deployed to Agents and to every surface that calls this endpoint. Renaming it would break
 * clients for no user-visible benefit; the UI never uses this word.
 */
export class AgentLoginDto {
  /** The agent number, the agent's confirmed phone number, or the internal id. */
  @IsString()
  @Length(6, 64)
  agentId!: string;

  @IsString()
  @IsAcceptableSignInCredential()
  password!: string;
}
