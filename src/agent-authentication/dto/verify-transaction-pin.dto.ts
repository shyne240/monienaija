import { IsString } from 'class-validator';

import { IsAcceptableTransactionPinEntry } from '../credential-format';

/**
 * Transaction authorization input.
 *
 * Deliberately permissive: authorization must accept a legacy-length PIN so an Agent who has not
 * yet rotated can still authorize. Tightening this to four digits would strand existing Agents
 * mid-transaction, which is exactly the lockout the contract forbids.
 *
 * This is the Agent's TRANSACTION PIN. It is not the sign-in passcode and cannot stand in for it.
 */
export class VerifyTransactionPinDto {
  @IsString()
  @IsAcceptableTransactionPinEntry()
  pin!: string;
}
