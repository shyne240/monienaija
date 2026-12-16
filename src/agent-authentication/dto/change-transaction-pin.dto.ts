import { IsString } from 'class-validator';

import { IsAcceptableTransactionPinEntry, IsAgentTransactionPin } from '../credential-format';

/**
 * Known-PIN change. `currentPin` proves possession of the EXISTING Transaction PIN through the
 * same hashing/lockout machinery as transaction authorization, and `newPin` replaces it.
 *
 * The asymmetry is the whole point of the transition:
 *   - currentPin → permissive (4 digits, or any legacy length 4–32). An Agent whose PIN predates
 *     the four-digit contract can still prove it and migrate, without being locked out.
 *   - newPin     → strict (exactly four digits). Once an Agent rotates, they are on the new rule.
 *
 * Never logged (the platform redacts PIN fields).
 */
export class ChangeTransactionPinDto {
  @IsString()
  @IsAcceptableTransactionPinEntry()
  currentPin!: string;

  @IsString()
  @IsAgentTransactionPin()
  newPin!: string;
}
