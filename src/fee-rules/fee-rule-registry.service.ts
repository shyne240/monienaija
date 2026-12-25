import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Raw, QueryFailedError, Repository } from 'typeorm';

import { AuditService } from '../operations/audit.service';
import { isUsableCustomerClass } from '../customer-class/customer-class-assignment.service';
import { CUSTOMER_CLASS_CODE_PATTERN } from '../customer-class/customer-class.enums';

import { FeeRuleDefinition } from './fee-rule.entity';
import { parseFeeBands, type FeeBand } from './fee-bands';

/**
 * V1-COMMERCIAL-03 — Fee Rule registry service (schema + administration foundation).
 *
 * SCHEMA ONLY:
 *  - This service never calculates, charges or posts anything. It manages fee rule DEFINITIONS.
 *  - ZERO production rules exist: nothing is seeded; rates are product/accounting decisions.
 *  - No wiring into any financial flow; V1 stays fee-free.
 *
 * Identity & versioning:
 *  - Identity = (product_code, currency, effective_from); unique among live rows. Identity
 *    fields cannot change on update — a different identity is a different rule.
 *  - Updates are version-checked (@VersionColumn optimistic locking) and audited with
 *    previous/new values, so historical administrative changes are explainable.
 *
 * Targeting is immutable rule identity: optional Arena 1 customer-class code, agent class and
 * institution scopes are recorded at creation. Rules are superseded with a new effective-dated
 * identity rather than changing historical applicability in place.
 */

export interface FeeRuleCreateInput {
  productCode: string;
  currency?: string;
  customerClassCode?: string | null;
  agentClassId?: string | null;
  institutionId?: string | null;
  flatFeeMinor?: string | number | null;
  percentageBps?: number | null;
  minimumFeeMinor?: string | number | null;
  maximumFeeMinor?: string | number | null;
  /** Fee by amount range; replaces flat, percentage, minimum and maximum. */
  amountBands?: unknown;
  vatBps?: number | null;
  effectiveFrom?: string | Date;
  effectiveTo?: string | Date | null;
  priority?: number;
  isActive?: boolean;
}

export interface FeeRuleUpdateInput {
  flatFeeMinor?: string | number | null;
  percentageBps?: number | null;
  minimumFeeMinor?: string | number | null;
  maximumFeeMinor?: string | number | null;
  /** Fee by amount range; replaces flat, percentage, minimum and maximum. */
  amountBands?: unknown;
  vatBps?: number | null;
  effectiveTo?: string | Date | null;
  priority?: number;
  isActive?: boolean;
  version: number;
}

export interface FeeRuleSafeProjection {
  id: string;
  productCode: string;
  currency: string;
  customerClassCode: string | null;
  agentClassId: string | null;
  institutionId: string | null;
  flatFeeMinor: string | null;
  percentageBps: number | null;
  minimumFeeMinor: string | null;
  maximumFeeMinor: string | null;
  amountBands: FeeBand[] | null;
  vatBps: number | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  priority: number;
  isActive: boolean;
  createdBy: string;
  updatedBy: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const MAX_BPS = 10000; // FeeEngine BASIS_POINTS convention — 10000 bps = 100%
const MAX_MINOR_UNITS = 9223372036854775807n; // PostgreSQL BIGINT ceiling (src/common/money)
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class FeeRuleRegistryService {
  constructor(
    @InjectRepository(FeeRuleDefinition) private readonly repo: Repository<FeeRuleDefinition>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  async createRule(
    input: FeeRuleCreateInput,
    actor: string,
    manager?: EntityManager,
  ): Promise<FeeRuleSafeProjection> {
    const productCode = this.normalizeProductCode(input.productCode);
    await this.assertProductExists(productCode);

    const currency = this.normalizeCurrency(input.currency ?? 'NGN');
    const customerClassCode = this.normalizeClassCode(input.customerClassCode);
    const agentClassId = this.normalizeTargetId(input.agentClassId, 'agentClassId');
    const institutionId = this.normalizeTargetId(input.institutionId, 'institutionId');
    const flatFeeMinor = this.parseOptionalMinor(input.flatFeeMinor, 'flatFeeMinor');
    const percentageBps = this.parseOptionalBps(input.percentageBps, 'percentageBps');
    const minimumFeeMinor = this.parseOptionalMinor(input.minimumFeeMinor, 'minimumFeeMinor');
    const maximumFeeMinor = this.parseOptionalMinor(input.maximumFeeMinor, 'maximumFeeMinor');
    const vatBps = this.parseOptionalBps(input.vatBps, 'vatBps');
    const amountBands = parseFeeBands(input.amountBands);
    this.assertBandsAlone(amountBands, [
      flatFeeMinor,
      percentageBps,
      minimumFeeMinor,
      maximumFeeMinor,
    ]);
    if (flatFeeMinor === null && percentageBps === null && amountBands === null) {
      throw new BadRequestException(
        'at least one pricing parameter is required (flatFeeMinor or percentageBps); use flatFeeMinor=0 for explicit ZERO/FREE rules',
      );
    }
    if (
      minimumFeeMinor !== null &&
      maximumFeeMinor !== null &&
      BigInt(minimumFeeMinor) > BigInt(maximumFeeMinor)
    ) {
      throw new BadRequestException('minimumFeeMinor cannot exceed maximumFeeMinor');
    }
    const effectiveFrom = this.parseDate(input.effectiveFrom ?? new Date(), 'effectiveFrom');
    const effectiveTo =
      input.effectiveTo === undefined || input.effectiveTo === null
        ? null
        : this.parseDate(input.effectiveTo, 'effectiveTo');
    if (effectiveTo !== null && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new BadRequestException('effectiveTo must be after effectiveFrom');
    }
    const priority = this.parsePriority(input.priority);
    const isActive =
      input.isActive === undefined ? true : this.parseBoolean(input.isActive, 'isActive');

    const run = async (m: EntityManager): Promise<FeeRuleDefinition> => {
      await this.assertTargetsExist(m, customerClassCode, agentClassId, institutionId);
      const repository = m.getRepository(FeeRuleDefinition);
      // Two fees of the same rank for the same people cannot be told apart, so every payment they
      // cover would be refused. Stop the second one here instead.
      if (isActive) {
        const clash = await m.query<Array<{ id: string }>>(
          `SELECT id FROM fee_rules
            WHERE product_code=$1::varchar AND currency=$2::varchar AND priority=$3::int
              AND is_active AND deleted_at IS NULL
              AND customer_class_code IS NOT DISTINCT FROM $4::varchar
              AND agent_class_id IS NOT DISTINCT FROM $5::uuid
              AND institution_id IS NOT DISTINCT FROM $6::uuid
              AND (effective_to IS NULL OR effective_to > $7::timestamptz)
              AND ($8::timestamptz IS NULL OR effective_from < $8::timestamptz)
            LIMIT 1`,
          [
            productCode,
            currency,
            priority,
            customerClassCode,
            agentClassId,
            institutionId,
            effectiveFrom,
            effectiveTo,
          ],
        );
        if (clash.length > 0)
          throw new ConflictException(
            'Another fee for the same people was put into use after this one was asked for. Set the fee again.',
          );
      }
      const entity = repository.create({
        productCode,
        currency,
        customerClassCode,
        agentClassId,
        institutionId,
        flatFeeMinor,
        percentageBps,
        minimumFeeMinor,
        maximumFeeMinor,
        amountBands,
        vatBps,
        effectiveFrom,
        effectiveTo,
        priority,
        isActive,
        createdBy: actor,
        updatedBy: actor,
        version: 1,
      } as never);
      const row = (await repository.save(entity as never)) as unknown as FeeRuleDefinition;
      await this.audit(row.id, 'CREATED', actor, undefined, this.ruleValues(row), m);
      return row;
    };

    let saved: FeeRuleDefinition;
    try {
      saved = manager ? await run(manager) : await this.dataSource.transaction(run);
    } catch (e) {
      if (this.isUniqueViolation(e)) {
        throw new ConflictException(
          `A fee rule for ${productCode}/${currency} with the same targeting and effective time already exists`,
        );
      }
      throw e;
    }
    return this.toSafe(saved);
  }

  async updateRule(
    id: string,
    input: FeeRuleUpdateInput,
    actor: string,
    manager?: EntityManager,
  ): Promise<FeeRuleSafeProjection> {
    const ruleId = this.normalizeId(id);

    const run = async (m: EntityManager): Promise<FeeRuleDefinition> => {
      const repository = m.getRepository(FeeRuleDefinition);
      const rule = await repository
        .createQueryBuilder('rule')
        .where('rule.id = :id', { id: ruleId })
        .setLock('pessimistic_write')
        .getOne();
      if (!rule) throw new NotFoundException(`Fee rule ${ruleId} not found`);
      this.assertVersion(rule.version, input.version);

      const previousValues = this.ruleValues(rule);
      if (input.flatFeeMinor !== undefined)
        rule.flatFeeMinor = this.parseOptionalMinor(input.flatFeeMinor, 'flatFeeMinor');
      if (input.percentageBps !== undefined)
        rule.percentageBps = this.parseOptionalBps(input.percentageBps, 'percentageBps');
      if (input.minimumFeeMinor !== undefined)
        rule.minimumFeeMinor = this.parseOptionalMinor(input.minimumFeeMinor, 'minimumFeeMinor');
      if (input.maximumFeeMinor !== undefined)
        rule.maximumFeeMinor = this.parseOptionalMinor(input.maximumFeeMinor, 'maximumFeeMinor');
      if (input.vatBps !== undefined) rule.vatBps = this.parseOptionalBps(input.vatBps, 'vatBps');
      if (input.amountBands !== undefined) rule.amountBands = parseFeeBands(input.amountBands);
      this.assertBandsAlone(rule.amountBands ?? null, [
        rule.flatFeeMinor,
        rule.percentageBps,
        rule.minimumFeeMinor,
        rule.maximumFeeMinor,
      ]);
      if (rule.flatFeeMinor === null && rule.percentageBps === null && !rule.amountBands) {
        throw new BadRequestException(
          'at least one pricing parameter must remain (flatFeeMinor or percentageBps)',
        );
      }
      if (
        rule.minimumFeeMinor !== null &&
        rule.maximumFeeMinor !== null &&
        BigInt(rule.minimumFeeMinor) > BigInt(rule.maximumFeeMinor)
      ) {
        throw new BadRequestException('minimumFeeMinor cannot exceed maximumFeeMinor');
      }
      if (input.effectiveTo !== undefined) {
        const effectiveTo =
          input.effectiveTo === null ? null : this.parseDate(input.effectiveTo, 'effectiveTo');
        if (effectiveTo !== null && effectiveTo.getTime() <= rule.effectiveFrom.getTime()) {
          throw new BadRequestException('effectiveTo must be after effectiveFrom');
        }
        rule.effectiveTo = effectiveTo;
      }
      if (input.priority !== undefined) rule.priority = this.parsePriority(input.priority);
      if (input.isActive !== undefined)
        rule.isActive = this.parseBoolean(input.isActive, 'isActive');
      if (input.isActive === true && rule.customerClassCode !== null) {
        await this.assertCustomerClassTargetUsable(m, rule.customerClassCode);
      }
      rule.updatedBy = actor;

      try {
        const savedRule = (await repository.save(rule as never)) as unknown as FeeRuleDefinition;
        await this.audit(
          savedRule.id,
          'UPDATED',
          actor,
          previousValues,
          this.ruleValues(savedRule),
          m,
        );
        return savedRule;
      } catch (e) {
        if (this.isVersionConflict(e) || this.isUniqueViolation(e)) {
          throw new ConflictException('Fee rule version conflict — stale version');
        }
        throw e;
      }
    };

    const saved = manager ? await run(manager) : await this.dataSource.transaction(run);
    return this.toSafe(saved);
  }

  async getRule(id: string, assignmentPrincipalId?: string): Promise<FeeRuleSafeProjection> {
    const ruleId = this.normalizeId(id);
    const rule = await this.repo.findOne({
      where: this.scopedWhere({ id: ruleId }, assignmentPrincipalId),
    });
    if (!rule) throw new NotFoundException(`Fee rule ${ruleId} not found`);
    return this.toSafe(rule);
  }

  // Apply access in the row/count queries themselves. A revoked assignment cannot be used
  // between an earlier membership lookup and the saved-rule read; unassigned sees only wildcards.
  private scopedWhere(where: Record<string, unknown>, assignmentPrincipalId?: string) {
    if (assignmentPrincipalId === undefined) return where;
    return {
      ...where,
      institutionId: Raw(
        (col) => `(${col} IS NULL OR EXISTS
      (SELECT 1 FROM workforce_institution_assignments s WHERE ${col} = s.institution_id
       AND s.principal_id=:reader AND s.status='ACTIVE'))`,
        { reader: assignmentPrincipalId },
      ),
    };
  }

  async listRules(params: {
    productCode?: string;
    currency?: string;
    isActive?: boolean;
    page?: number;
    limit?: number;
    assignmentPrincipalId?: string;
  }): Promise<{
    data: FeeRuleSafeProjection[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
  }> {
    const page = this.normalizePage(params.page);
    const limit = this.normalizeLimit(params.limit);
    const skip = (page - 1) * limit;
    const where: Record<string, unknown> = {};
    if (params.productCode) where['productCode'] = this.normalizeProductCode(params.productCode);
    if (params.currency) where['currency'] = this.normalizeCurrency(params.currency);
    if (params.isActive !== undefined) where['isActive'] = params.isActive;
    const [rows, total] = await this.repo.findAndCount({
      where: this.scopedWhere(where, params.assignmentPrincipalId),
      order: { productCode: 'ASC', effectiveFrom: 'ASC', id: 'ASC' } as never,
      skip,
      take: limit,
      withDeleted: false,
    });
    const data = (rows as unknown as FeeRuleDefinition[]).map((r) => this.toSafe(r));
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return { data, total, page, limit, totalPages, hasNextPage: page < totalPages };
  }

  async countRules(): Promise<number> {
    return this.repo.count();
  }

  // ── internals ──

  private normalizeId(id: unknown): string {
    if (typeof id !== 'string' || !UUID_PATTERN.test(id.trim()))
      throw new BadRequestException('id must be a UUID');
    return id.trim().toLowerCase();
  }

  private normalizeProductCode(code: unknown): string {
    if (typeof code !== 'string' || !code.trim())
      throw new BadRequestException('productCode is required');
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(normalized))
      throw new BadRequestException('productCode must match ^[A-Z0-9_]{3,80}$');
    return normalized;
  }

  private normalizeCurrency(currency: unknown): string {
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency.trim().toUpperCase())) {
      throw new BadRequestException('currency must be a 3-letter uppercase ISO code');
    }
    return currency.trim().toUpperCase();
  }

  private normalizeClassCode(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') {
      throw new BadRequestException('customerClassCode must match ^[A-Z0-9_]{3,80}$');
    }
    const normalized = value.trim().toUpperCase();
    if (!CUSTOMER_CLASS_CODE_PATTERN.test(normalized)) {
      throw new BadRequestException('customerClassCode must match ^[A-Z0-9_]{3,80}$');
    }
    return normalized;
  }

  private normalizeTargetId(value: unknown, field: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim()))
      throw new BadRequestException(`${field} must be a UUID`);
    return value.trim().toLowerCase();
  }

  private async assertTargetsExist(
    manager: EntityManager,
    customerClassCode: string | null,
    agentClassId: string | null,
    institutionId: string | null,
  ): Promise<void> {
    if (customerClassCode) {
      await this.assertCustomerClassTargetUsable(manager, customerClassCode);
    }
    if (agentClassId) {
      const rows: unknown[] = await manager.query(
        `SELECT id FROM agent_classes WHERE id = $1 AND deleted_at IS NULL`,
        [agentClassId],
      );
      if (!rows.length) throw new NotFoundException(`Agent class ${agentClassId} not found`);
    }
    if (institutionId) {
      const rows: unknown[] = await manager.query(
        `SELECT id FROM financial_institutions WHERE id = $1 AND deleted_at IS NULL`,
        [institutionId],
      );
      if (!rows.length) throw new NotFoundException(`Institution ${institutionId} not found`);
    }
  }

  private async assertCustomerClassTargetUsable(
    manager: EntityManager,
    customerClassCode: string,
  ): Promise<void> {
    const rows: Array<{
      id: string;
      status: string;
      enabled: boolean;
      configuration_status: string;
      deleted_at: Date | null;
    }> = await manager.query(
      `SELECT id, status, enabled, configuration_status, deleted_at
         FROM customer_classes
        WHERE code = $1 AND deleted_at IS NULL
        FOR SHARE`,
      [customerClassCode],
    );
    const target = rows[0];
    if (!target) {
      throw new NotFoundException(`Customer class ${customerClassCode} not found`);
    }
    if (
      !isUsableCustomerClass({
        enabled: Boolean(target.enabled),
        status: target.status,
        configurationStatus: target.configuration_status,
        deletedAt: target.deleted_at,
      })
    ) {
      throw new ConflictException(
        `Customer class ${customerClassCode} is not available for fee rule targeting`,
      );
    }
  }

  private async assertProductExists(productCode: string): Promise<void> {
    const rows: Array<{ code: string }> = await this.dataSource.query(
      `SELECT code FROM products WHERE code = $1 AND deleted_at IS NULL`,
      [productCode],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Product ${productCode} does not exist in the product catalogue`);
    }
  }

  private parseOptionalMinor(value: unknown, field: string): string | null {
    if (value === undefined || value === null) return null;
    let big: bigint;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value))
        throw new BadRequestException(`${field} must be an integer`);
      big = BigInt(value);
    } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
      big = BigInt(value.trim());
    } else {
      throw new BadRequestException(`${field} must be a non-negative integer`);
    }
    if (big < 0n) throw new BadRequestException(`${field} cannot be negative`);
    if (big > MAX_MINOR_UNITS)
      throw new BadRequestException(`${field} must fit in a PostgreSQL BIGINT`);
    return big.toString();
  }

  private parseOptionalBps(value: unknown, field: string): number | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      throw new BadRequestException(`${field} must be an integer number of basis points`);
    }
    if (value < 0) throw new BadRequestException(`${field} cannot be negative`);
    if (value > MAX_BPS)
      throw new BadRequestException(`${field} cannot exceed ${MAX_BPS} basis points (100%)`);
    return value;
  }

  private assertBandsAlone(bands: FeeBand[] | null, others: unknown[]): void {
    if (bands !== null && others.some((value) => value !== null && value !== undefined))
      throw new BadRequestException(
        'a fee by amount range cannot also have a flat fee, percentage, minimum or maximum',
      );
  }

  private parsePriority(value: unknown): number {
    if (value === undefined) return 0;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1000000) {
      throw new BadRequestException('priority must be an integer between 0 and 1000000');
    }
    return value;
  }

  private parseBoolean(value: unknown, field: string): boolean {
    if (typeof value !== 'boolean') throw new BadRequestException(`${field} must be a boolean`);
    return value;
  }

  private parseDate(value: unknown, field: string): Date {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime()))
      throw new BadRequestException(`${field} must be a valid date`);
    return date;
  }

  private assertVersion(current: number, incoming: number): void {
    if (incoming !== current) throw new ConflictException('Version conflict — stale version');
  }

  private normalizePage(page?: number): number {
    const p = page ?? 1;
    if (!Number.isSafeInteger(p) || p < 1)
      throw new BadRequestException('page must be a positive integer');
    return p;
  }

  private normalizeLimit(limit?: number): number {
    const l = limit ?? 20;
    if (!Number.isSafeInteger(l) || l < 1 || l > 100)
      throw new BadRequestException('limit must be between 1 and 100');
    return l;
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof QueryFailedError && (error as unknown as { code?: string }).code === '23505'
    );
  }

  private isVersionConflict(error: unknown): boolean {
    return (error as { name?: string } | null)?.name === 'OptimisticLockVersionMismatchError';
  }

  private async audit(
    entityId: string,
    action: 'CREATED' | 'UPDATED',
    actor: string,
    previousValues: Record<string, unknown> | undefined,
    newValues: Record<string, unknown>,
    manager?: EntityManager,
  ): Promise<void> {
    if (!this.auditService) return;
    const write = async (m: EntityManager): Promise<void> => {
      await this.auditService!.record(m, {
        entityType: 'FEE_RULE',
        entityId,
        action,
        actor,
        previousValues,
        newValues,
      } as never);
    };
    try {
      if (manager) await manager.transaction(write);
      else await this.dataSource.transaction(write);
    } catch {
      // best-effort audit, consistent with limit-catalog/product-catalog convention
    }
  }

  private ruleValues(r: FeeRuleDefinition): Record<string, unknown> {
    return {
      id: r.id,
      productCode: r.productCode,
      currency: r.currency,
      customerClassCode: r.customerClassCode,
      agentClassId: r.agentClassId,
      institutionId: r.institutionId,
      flatFeeMinor: r.flatFeeMinor,
      percentageBps: r.percentageBps,
      minimumFeeMinor: r.minimumFeeMinor,
      maximumFeeMinor: r.maximumFeeMinor,
      amountBands: r.amountBands ?? null,
      vatBps: r.vatBps,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      priority: r.priority,
      isActive: r.isActive,
      version: r.version,
    };
  }

  /** Safe projection: rule definition facts only. The schema carries no secrets or credentials. */
  private toSafe(row: FeeRuleDefinition): FeeRuleSafeProjection {
    return {
      id: row.id,
      productCode: row.productCode,
      currency: row.currency,
      customerClassCode: row.customerClassCode,
      agentClassId: row.agentClassId,
      institutionId: row.institutionId,
      flatFeeMinor: row.flatFeeMinor,
      percentageBps: row.percentageBps,
      minimumFeeMinor: row.minimumFeeMinor,
      maximumFeeMinor: row.maximumFeeMinor,
      amountBands: row.amountBands ?? null,
      vatBps: row.vatBps,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      priority: row.priority,
      isActive: row.isActive,
      createdBy: row.createdBy,
      updatedBy: row.updatedBy ?? null,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
