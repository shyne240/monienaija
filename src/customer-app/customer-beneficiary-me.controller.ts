import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { CustomerBeneficiaryService } from '../customer-beneficiary/customer-beneficiary.service';
import type { CustomerBeneficiaryView } from '../customer-beneficiary/customer-beneficiary.types';
import type { RecipientResolution } from '../agent/agent-receiving-number.types';
import {
  CustomerBeneficiaryStatus,
  CustomerBeneficiaryType,
} from '../customer-beneficiary/customer-beneficiary.enums';
import { RecipientResolutionService } from '../agent/recipient-resolution.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

function requireCustomerPrincipal(req: AuthenticatedRequest): AuthorizationPrincipal {
  const principal = req.authorizationPrincipal;
  if (!principal || principal.type !== 'CUSTOMER' || !principal.customerId) {
    throw new UnauthorizedException('Customer authentication required');
  }
  return principal;
}

function normalizePageLimit(pageRaw?: string, limitRaw?: string): { page: number; limit: number } {
  const p = pageRaw ? parseInt(pageRaw, 10) : 1;
  const l = limitRaw ? parseInt(limitRaw, 10) : 20;
  const page = Number.isSafeInteger(p) && p >= 1 ? p : 1;
  let limit = Number.isSafeInteger(l) && l >= 1 ? l : 20;
  if (limit > 100) limit = 100;
  return { page, limit };
}

// Some older projections can include this optional field; retain the existing fallback.
type BeneficiaryView = CustomerBeneficiaryView & {
  normalizedDestinationIdentifier?: string | null;
};

function toSafeProjection(view: BeneficiaryView, beneficiaryCustomerId: string | null) {
  // BANK_ACCOUNT details are the caller's own saved beneficiary; exposing them here lets the
  // app render a usable picker. They are never populated for wallet-recipient beneficiaries.
  const isBankAccount = view.type === CustomerBeneficiaryType.BANK_ACCOUNT;
  return {
    id: view.id,
    nickname: view.nickname,
    beneficiaryCustomerId,
    beneficiaryType: view.type,
    recipientType: view.walletRecipientType ?? null,
    recipientId: view.walletRecipientId ?? null,
    displayName: view.displayName,
    bankCode: isBankAccount ? (view.destinationInstitution ?? null) : null,
    destinationName: isBankAccount ? (view.destinationName ?? null) : null,
    receivingNumber: view.destinationIdentifier ?? view.normalizedDestinationIdentifier ?? null,
    isVerified: !!view.verified,
    // v2 Part B — saving preference only; never eligibility/status.
    saved: view.saved,
    isActive: view.status === CustomerBeneficiaryStatus.ACTIVE,
    status: view.status,
    createdAt: view.createdAt,
  };
}

@Controller('customers/me/beneficiaries')
export class CustomerBeneficiaryMeController {
  constructor(
    private readonly beneficiaryService: CustomerBeneficiaryService,
    private readonly recipientService: RecipientResolutionService,
    private readonly dataSource: DataSource,
  ) {}

  // GET /customers/me/beneficiaries?page=1&limit=20
  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const principal = requireCustomerPrincipal(req);
    const { page: normalizedPage, limit: normalizedLimit } = normalizePageLimit(page, limit);
    // Use service list then paginate deterministically; service already filters deleted and validates customer
    const all = await this.beneficiaryService.listBeneficiaries(principal.customerId!);
    // Deterministic: sort by createdAt ASC, id ASC (service already does sortByCreatedAt, but ensure)
    const sorted: BeneficiaryView[] = [...all].sort((a, b) => {
      const ca = new Date(a.createdAt).getTime();
      const cb = new Date(b.createdAt).getTime();
      if (ca !== cb) return ca - cb;
      return String(a.id).localeCompare(String(b.id));
    });
    const total = sorted.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / normalizedLimit);
    const offset = (normalizedPage - 1) * normalizedLimit;
    const pageItems = sorted.slice(offset, offset + normalizedLimit);

    // Resolve beneficiaryCustomerId for each via DataSource query (single query per beneficiary, but bounded max 100)
    // For performance, we do batch lookup via DataSource for all destinationIdentifiers at once
    const safeItems: Array<ReturnType<typeof toSafeProjection>> = [];
    for (const view of pageItems) {
      let beneficiaryCustomerId: string | null = null;
      try {
        // Try to resolve via RecipientResolutionService for canonical phone; if fails, fallback to null
        // Use destinationIdentifier normalized
        const dest = view.destinationIdentifier ?? view.normalizedDestinationIdentifier;
        if (dest) {
          try {
            const res = await this.recipientService.resolve(String(dest));
            if (
              res.ownerType === 'CUSTOMER' &&
              (!view.walletRecipientId ||
                (view.walletRecipientType === res.ownerType &&
                  view.walletRecipientId === res.ownerId))
            )
              beneficiaryCustomerId = res.ownerId;
          } catch {
            // A failed or ambiguous resolution must remain unresolved. A direct phone
            // lookup here would bypass the resolver's identity and collision checks.
          }
        }
      } catch {
        // Keep an unresolved customer ID when resolution fails.
      }
      safeItems.push(toSafeProjection(view, beneficiaryCustomerId));
    }

    return {
      items: safeItems,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
        totalPages,
        hasNextPage: normalizedPage < totalPages,
      },
    };
  }

  // POST /customers/me/beneficiaries {nickname, beneficiaryIdentifier}
  @Post()
  @HttpCode(201)
  async create(
    @Req() req: AuthenticatedRequest,
    @Body()
    dto: {
      nickname?: string;
      beneficiaryIdentifier?: string;
      displayName?: string;
      identifier?: string;
      receivingNumber?: string;
      saveRecipient?: boolean;
    },
  ) {
    const principal = requireCustomerPrincipal(req);
    const nicknameRaw = dto?.nickname;
    const identifierRaw = dto?.beneficiaryIdentifier ?? dto?.identifier ?? dto?.receivingNumber;
    if (typeof identifierRaw !== 'string' || identifierRaw.trim().length === 0) {
      throw new BadRequestException('beneficiaryIdentifier is required');
    }
    if (dto?.saveRecipient !== undefined && typeof dto.saveRecipient !== 'boolean') {
      throw new BadRequestException('saveRecipient must be a boolean');
    }
    const beneficiaryIdentifier = String(identifierRaw).trim();
    let nickname: string | undefined = undefined;
    if (nicknameRaw !== undefined && nicknameRaw !== null) {
      if (typeof nicknameRaw !== 'string')
        throw new BadRequestException('nickname must be a string');
      const trimmed = nicknameRaw.trim();
      if (trimmed.length === 0) throw new BadRequestException('nickname must not be empty');
      if (trimmed.length > 120)
        throw new BadRequestException('nickname must be at most 120 characters');
      nickname = trimmed;
    }

    let resolution: RecipientResolution;
    try {
      resolution = await this.recipientService.resolve(beneficiaryIdentifier);
    } catch (error: unknown) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof BadRequestException || error instanceof NotFoundException)
        throw new BadRequestException('Invalid beneficiaryIdentifier');
      throw error;
    }
    const view = await this.beneficiaryService.createResolvedWalletBeneficiary(
      { type: 'CUSTOMER', id: principal.customerId! },
      resolution,
      nickname,
      dto?.saveRecipient ?? true,
    );
    return toSafeProjection(view, resolution.ownerType === 'CUSTOMER' ? resolution.ownerId : null);
  }

  // GET /customers/me/beneficiaries/:beneficiaryId
  @Get(':beneficiaryId')
  async getOne(@Req() req: AuthenticatedRequest, @Param('beneficiaryId') beneficiaryId: string) {
    const principal = requireCustomerPrincipal(req);
    if (
      !beneficiaryId ||
      typeof beneficiaryId !== 'string' ||
      !/^[0-9a-fA-F-]{36}$/.test(beneficiaryId.trim())
    ) {
      throw new BadRequestException('Invalid beneficiaryId');
    }
    let view: BeneficiaryView;
    try {
      view = await this.beneficiaryService.getBeneficiary(principal.customerId!, beneficiaryId);
    } catch (e: unknown) {
      // Map not found to generic 404 without leaking existence
      if (e instanceof NotFoundException) throw new NotFoundException('Beneficiary not found');
      throw e;
    }
    // Resolve beneficiaryCustomerId
    let beneficiaryCustomerId: string | null = null;
    try {
      const dest = view.destinationIdentifier ?? view.normalizedDestinationIdentifier;
      if (dest) {
        const res = await this.recipientService.resolve(String(dest));
        if (
          res.ownerType === 'CUSTOMER' &&
          (!view.walletRecipientId ||
            (view.walletRecipientType === res.ownerType && view.walletRecipientId === res.ownerId))
        )
          beneficiaryCustomerId = res.ownerId;
      }
    } catch {
      // Keep an unresolved customer ID when resolution fails.
    }
    return toSafeProjection(view, beneficiaryCustomerId);
  }

  // PATCH /customers/me/beneficiaries/:beneficiaryId {nickname?, isActive?, status?}
  @Patch(':beneficiaryId')
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('beneficiaryId') beneficiaryId: string,
    @Body() dto: Record<string, unknown>,
  ) {
    const principal = requireCustomerPrincipal(req);
    if (
      !beneficiaryId ||
      typeof beneficiaryId !== 'string' ||
      !/^[0-9a-fA-F-]{36}$/.test(beneficiaryId.trim())
    ) {
      throw new BadRequestException('Invalid beneficiaryId');
    }
    const allowed = new Set(['nickname', 'isActive', 'status', 'is_active', 'saved']);
    const keys = Object.keys(dto ?? {});
    for (const k of keys) {
      if (!allowed.has(k)) {
        throw new BadRequestException(`Field '${k}' is not allowed`);
      }
    }
    if (dto?.saved !== undefined && typeof dto.saved !== 'boolean') {
      throw new BadRequestException('saved must be a boolean');
    }
    // Fetch ownership enforced
    let current: BeneficiaryView;
    try {
      current = await this.beneficiaryService.getBeneficiary(principal.customerId!, beneficiaryId);
    } catch (e: unknown) {
      if (e instanceof NotFoundException) throw new NotFoundException('Beneficiary not found');
      throw e;
    }

    let updatedView: BeneficiaryView = current;
    let didUpdate = false;

    // Handle nickname if provided
    if (dto.nickname !== undefined) {
      const raw = dto.nickname;
      if (typeof raw !== 'string') throw new BadRequestException('nickname must be a string');
      const trimmed = raw.trim();
      if (trimmed.length === 0) throw new BadRequestException('nickname must not be empty');
      if (trimmed.length > 120)
        throw new BadRequestException('nickname must be at most 120 characters');
      if (trimmed !== current.nickname) {
        // Direct update via DataSource with ownership check, no ledger, audit via service? We'll do direct save and manual audit is inside service? For nickname, service does not support, so we do direct repository update
        // Reuse DataSource transaction with single scoped query
        await this.dataSource.query(
          `UPDATE customer_beneficiaries SET nickname = $1, updated_at = NOW(), version = version + 1 WHERE id = $2 AND customer_id = $3 AND deleted_at IS NULL`,
          [trimmed, beneficiaryId, principal.customerId!],
        );
        // Verify update succeeded
        const maybe: Array<{ id: string }> = await this.dataSource.query(
          `SELECT id FROM customer_beneficiaries WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL LIMIT 1`,
          [beneficiaryId, principal.customerId!],
        );
        if (!maybe[0]) throw new NotFoundException('Beneficiary not found');
        didUpdate = true;
      }
    }

    // Handle status / isActive
    let desiredStatus: CustomerBeneficiaryStatus | undefined = undefined;
    if (dto.status !== undefined) {
      // Preserve the existing string conversion before checking the allowed statuses.
      // O24 · Saved beneficiaries — optional management (v8 p13 "Remove"): DELETED is the
      // designed removal action. It travels the same audited service transition as any
      // other status change (soft-delete, history STATUS_CHANGED, immutable afterwards) —
      // never a silent row drop, and never conflated with SUSPENDED (which stays the
      // reversible isActive=false path; a transfer's Save option being off must never
      // suspend an existing saved beneficiary).
      const rawStatus = String(dto.status as string)
        .trim()
        .toUpperCase();
      if (
        rawStatus !== (CustomerBeneficiaryStatus.ACTIVE as string) &&
        rawStatus !== (CustomerBeneficiaryStatus.SUSPENDED as string) &&
        rawStatus !== (CustomerBeneficiaryStatus.DELETED as string)
      ) {
        throw new BadRequestException('status must be ACTIVE, SUSPENDED or DELETED');
      }
      desiredStatus = rawStatus as CustomerBeneficiaryStatus;
    } else if (dto.isActive !== undefined || dto.is_active !== undefined) {
      const raw = dto.isActive ?? dto.is_active;
      if (typeof raw !== 'boolean') throw new BadRequestException('isActive must be a boolean');
      desiredStatus = raw ? CustomerBeneficiaryStatus.ACTIVE : CustomerBeneficiaryStatus.SUSPENDED;
    }

    // v2 — `saved` rides a status change only when a status change is present; a
    // preference-only request is delegated to the dedicated owner-scoped primitive,
    // which structurally cannot mutate status or verification.
    const savedToggle: boolean | undefined = dto.saved !== undefined ? dto.saved : undefined;
    const statusChanging = !!desiredStatus && desiredStatus !== current.status;
    if (statusChanging || savedToggle !== undefined) {
      // If nickname was updated, need fresh version
      const fresh = await this.beneficiaryService.getBeneficiary(
        principal.customerId!,
        beneficiaryId,
      );
      try {
        updatedView = statusChanging
          ? await this.beneficiaryService.updateBeneficiary(principal.customerId!, beneficiaryId, {
              status: desiredStatus as CustomerBeneficiaryStatus,
              actor: principal.customerId!,
              version: fresh.version,
              ...(savedToggle !== undefined ? { saved: savedToggle } : {}),
            })
          : await this.beneficiaryService.setSavedPreference(
              { type: 'CUSTOMER', id: principal.customerId! },
              beneficiaryId,
              { saved: savedToggle!, actor: principal.customerId!, version: fresh.version },
            );
        didUpdate = true;
      } catch (e: unknown) {
        if (e instanceof ConflictException || e instanceof BadRequestException) throw e;
        if (e instanceof NotFoundException) throw new NotFoundException('Beneficiary not found');
        throw e;
      }
    } else if (didUpdate) {
      updatedView = await this.beneficiaryService.getBeneficiary(
        principal.customerId!,
        beneficiaryId,
      );
    }

    // If no field changed, return current safe projection
    let beneficiaryCustomerId: string | null = null;
    try {
      const dest = updatedView.destinationIdentifier ?? updatedView.normalizedDestinationIdentifier;
      if (dest) {
        const res = await this.recipientService.resolve(String(dest));
        if (
          res.ownerType === 'CUSTOMER' &&
          (!updatedView.walletRecipientId ||
            (updatedView.walletRecipientType === res.ownerType &&
              updatedView.walletRecipientId === res.ownerId))
        )
          beneficiaryCustomerId = res.ownerId;
      }
    } catch {
      // Keep an unresolved customer ID when resolution fails.
    }
    return toSafeProjection(updatedView, beneficiaryCustomerId);
  }

  // PATCH /customers/me/beneficiaries/:beneficiaryId/saved — owner-scoped,
  // preference-ONLY update (v2 verification, point 2). The whitelist accepts exactly
  // {saved, version?}: status/verification fields are rejected outright, and this
  // handler has no code path that can touch them.
  @Patch(':beneficiaryId/saved')
  async patchSaved(
    @Req() req: AuthenticatedRequest,
    @Param('beneficiaryId') beneficiaryId: string,
    @Body() dto: Record<string, unknown>,
  ) {
    const principal = requireCustomerPrincipal(req);
    if (
      !beneficiaryId ||
      typeof beneficiaryId !== 'string' ||
      !/^[0-9a-fA-F-]{36}$/.test(beneficiaryId.trim())
    ) {
      throw new BadRequestException('Invalid beneficiaryId');
    }
    const allowed = new Set(['saved', 'version']);
    for (const k of Object.keys(dto ?? {})) {
      if (!allowed.has(k)) {
        throw new BadRequestException(`Field '${k}' is not allowed`);
      }
    }
    if (typeof dto.saved !== 'boolean') {
      throw new BadRequestException('saved must be a boolean');
    }
    let version: number | undefined;
    if (dto.version !== undefined) {
      if (typeof dto.version !== 'number' || !Number.isInteger(dto.version) || dto.version < 1) {
        throw new BadRequestException('version must be a positive integer');
      }
      version = dto.version;
    }
    let updated: BeneficiaryView;
    try {
      updated = await this.beneficiaryService.setSavedPreference(
        { type: 'CUSTOMER', id: principal.customerId! },
        beneficiaryId.trim(),
        { saved: dto.saved, actor: principal.customerId!, version },
      );
    } catch (e: unknown) {
      if (e instanceof ConflictException || e instanceof BadRequestException) throw e;
      if (e instanceof NotFoundException) throw new NotFoundException('Beneficiary not found');
      throw e;
    }
    // Same beneficiaryCustomerId resolution as the other me-surface responses.
    let beneficiaryCustomerId: string | null = null;
    try {
      const dest = updated.destinationIdentifier ?? updated.normalizedDestinationIdentifier;
      if (dest) {
        const res = await this.recipientService.resolve(String(dest));
        if (
          res.ownerType === 'CUSTOMER' &&
          (!updated.walletRecipientId ||
            (updated.walletRecipientType === res.ownerType &&
              updated.walletRecipientId === res.ownerId))
        )
          beneficiaryCustomerId = res.ownerId;
      }
    } catch {
      // Keep an unresolved customer ID when resolution fails.
    }
    return toSafeProjection(updated, beneficiaryCustomerId);
  }
}
