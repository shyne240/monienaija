import { IsOptional as OptionalActor } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

import { TrustedDeviceStatus } from '../customer-authentication.enums';

export class UpdateTrustedDeviceDto {
  @IsEnum(TrustedDeviceStatus)
  status!: TrustedDeviceStatus;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  version?: number;

  // Legacy compatibility only; controllers replace this with authenticated identity.
  @OptionalActor()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(160)
  actor?: string;
}
