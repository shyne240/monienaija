import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import {
  ProductConfigurationStatus,
  ProductDomain,
  ProductStatus,
} from '../product-catalog.enums';

function trim(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Aligns request-time DTO normalization with `ProductCatalogService.normalizeDescription()`:
 * whitespace-only/empty strings normalize to `null` before fingerprinting (clearing description),
 * while omitted (`undefined`) stays `undefined` so partial updates preserve the stored value.
 */
function normalizeDescription(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * V1-COMMERCIAL-02 / Arena33 F1 backend closure — request-time DTO for governed partial product
 * modification (`PATCH /api/v1/internal/products/:code` and `.../execute-modify`).
 *
 * Immutable identity fields (`code`, `currency`, `productScope`) are intentionally excluded so
 * the global `ValidationPipe` (`whitelist: true, forbidNonWhitelisted: true`) rejects attempts to
 * supply them. Nullable `description` permits `null` (or blank/whitespace) to clear; non-nullable
 * mutable fields reject `null` and malformed values whenever provided (`@ValidateIf` skips only
 * `undefined`).
 */
export class UpdateProductDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MinLength(1, { message: 'name must contain 1 to 160 characters' })
  @MaxLength(160, { message: 'name must contain 1 to 160 characters' })
  name?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizeDescription(value))
  @IsString()
  @MaxLength(500, { message: 'description must contain at most 500 characters' })
  description?: string | null;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ProductDomain)
  domain?: ProductDomain;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ProductStatus)
  status?: ProductStatus;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ProductConfigurationStatus)
  configurationStatus?: ProductConfigurationStatus;

  @IsInt()
  @Min(1)
  version!: number;

  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MinLength(1, { message: 'reason must contain 1 to 500 characters' })
  @MaxLength(500, { message: 'reason must contain 1 to 500 characters' })
  reason!: string;
}
