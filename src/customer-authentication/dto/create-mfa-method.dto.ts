import { IsOptional as OptionalActor } from 'class-validator';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { MfaMethodType } from '../customer-authentication.enums';

export class CreateMfaMethodDto {
  @IsEnum(MfaMethodType)
  type!: MfaMethodType;

  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(160)
  label!: string;

  @IsString()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(512)
  @Matches(/^\S+$/)
  identifierHash?: string;

  @IsBoolean()
  isPrimary!: boolean;

  // Legacy compatibility only; controllers replace this with authenticated identity.
  @OptionalActor()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(160)
  actor?: string;
}
