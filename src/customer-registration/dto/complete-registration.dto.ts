import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength, Validate } from 'class-validator';

import { normalizeCustomerText } from '../../customer/customer-validation';
import { CustomerFieldPolicyConstraint } from '../../customer/customer-validation.constraints';

export class CompleteRegistrationDto {
  /** Must match (after normalization) the phone that passed OTP verification. */
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeCustomerText(value) : value,
  )
  @MinLength(10)
  @MaxLength(40)
  @Validate(CustomerFieldPolicyConstraint, ['nigerianPhone'])
  phone!: string;

  /** One-time token returned by POST /customers/registration/otp/verify. */
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(20)
  @MaxLength(128)
  verificationToken!: string;

  /** Login credential for customer self-service authentication.
   *  ARENA 20 credential contract: exactly six numeric digits (the login passcode).
   *  Issuance is validated authoritatively here; verification of existing credentials
   *  stays permissive so pre-transition users are not stranded. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/)
  @MaxLength(128)
  password?: string;

  /** Optional customer display name. */
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeCustomerText(value) : value,
  )
  @Validate(CustomerFieldPolicyConstraint, ['name', 100])
  displayName?: string;

  /** Optional idempotency key for network retry safety. */
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(8)
  @MaxLength(255)
  idempotencyKey?: string;
}
