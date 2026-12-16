import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

import {
  PRODUCT_CODE_PATTERN,
  ProductConfigurationStatus,
  ProductDomain,
  ProductScope,
  ProductStatus,
} from '../product-catalog.enums';

function trim(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimUpper(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toUpperCase() : value;
}

/**
 * Aligns request-time DTO normalization with `ProductCatalogService.normalizeDescription()`:
 * whitespace-only/empty strings normalize to `null` before fingerprinting so approval payloads
 * match the persisted representation, while `undefined` stays `undefined` and explicit `null`
 * stays `null`. Non-string values pass through so `@IsString()` rejects them with 400.
 */
function normalizeDescription(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * V1-COMMERCIAL-02 / Arena33 F1 backend closure — request-time DTO for governed product creation
 * (`POST /api/v1/internal/products` and `.../execute-create`).
 *
 * Mirrors `ProductCatalogService.createProduct`, `product-catalog.enums.ts`, `products` CHECK
 * constraints, and the Admin Web `validateProductAuthoringValues` contract. Every required
 * catalogue field must be supplied explicitly; `enabled` stays optional (fail-closed `false` at
 * execution when omitted), and `description` stays nullable.
 */
export class CreateProductDto {
  @Transform(({ value }: { value: unknown }) => trimUpper(value))
  @IsString()
  @Matches(PRODUCT_CODE_PATTERN, { message: 'code must match ^[A-Z0-9_]{3,80}$' })
  code!: string;

  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MinLength(1, { message: 'name must contain 1 to 160 characters' })
  @MaxLength(160, { message: 'name must contain 1 to 160 characters' })
  name!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizeDescription(value))
  @IsString()
  @MaxLength(500, { message: 'description must contain at most 500 characters' })
  description?: string | null;

  @IsEnum(ProductDomain)
  domain!: ProductDomain;

  @Transform(({ value }: { value: unknown }) => trimUpper(value))
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter uppercase ISO code' })
  currency!: string;

  @IsEnum(ProductScope)
  productScope!: ProductScope;

  @IsEnum(ProductStatus)
  status!: ProductStatus;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @IsEnum(ProductConfigurationStatus)
  configurationStatus!: ProductConfigurationStatus;

  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MinLength(1, { message: 'reason must contain 1 to 500 characters' })
  @MaxLength(500, { message: 'reason must contain 1 to 500 characters' })
  reason!: string;
}
