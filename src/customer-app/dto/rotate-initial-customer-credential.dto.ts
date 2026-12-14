import { IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

/** V1-CUSTOMER-CREDENTIALS-01 — mandatory first-login rotation of a workforce-issued
 *  temporary credential. currentPassword proves possession of the temporary secret;
 *  newPassword replaces it. Never logged (platform redacts password fields). */
export class RotateInitialCustomerCredentialDto {
  @IsUUID()
  customerId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'newPassword must be a six-digit login passcode' })
  newPassword!: string;
}
