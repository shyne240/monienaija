import { IsOptional, IsString } from 'class-validator';

import { IsAcceptableTransactionPinEntry, IsAgentTransactionPin } from '../credential-format';

/**
 * Set (create) the Agent transaction PIN — four numeric digits, enforced server-side.
 *
 * `pinConfirmation`, when supplied, must be the same four digits. It is optional because it is a
 * client-side typo guard, not part of the security contract.
 *
 * This DTO is for CREATING a PIN that does not exist yet. Proving an existing (possibly legacy)
 * PIN is a different operation — see `change-transaction-pin.dto.ts`.
 */
export class SetTransactionPinDto {
  @IsString()
  @IsAgentTransactionPin()
  pin!: string;

  @IsOptional()
  @IsString()
  @IsAcceptableTransactionPinEntry()
  pinConfirmation?: string;
}
