import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { CustomerBeneficiaryStatus } from '../customer-beneficiary.enums';

export class UpdateCustomerBeneficiaryDto {
  @IsEnum(CustomerBeneficiaryStatus)
  status!: CustomerBeneficiaryStatus;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  version?: number;

  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(160)
  actor!: string;

  /**
   * Saving preference toggle. Touches only `saved_at` (+version) — never status, verified
   * or eligibility. With `status` equal to the current status this is a preference-only
   * update (BANK-IDENTITY-SAVING-PROPOSAL v2, Part B).
   */
  @IsBoolean()
  @IsOptional()
  saved?: boolean;
}
