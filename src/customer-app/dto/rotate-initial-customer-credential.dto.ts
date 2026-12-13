import { IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

/** V1-CUSTOMER-CREDENTIALS-01 — mandatory first-login rotation of a workforce-issued
 *  temporary credential. currentPassword proves possession of the temporary secret;
 *  newPassword replaces it. Never logged (platform redacts password fields).
 *  ARENA 20 credential contract: the replacement login credential is exactly six
 *  numeric digits. The temporary current credential stays permissive (any format)
 *  so existing users are never stranded before rotation. */
export class RotateInitialCustomerCredentialDto {
  @IsUUID()
  customerId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  @IsString()
  @Matches(/^\d{6}$/)
  @MaxLength(128)
  newPassword!: string;
}
