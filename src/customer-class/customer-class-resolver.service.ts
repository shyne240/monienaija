import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { isUsableCustomerClass } from './customer-class-assignment.service';
import type {
  CustomerClassResolution,
  CustomerClassResolutionSource,
  EffectiveCustomerClass,
} from './customer-class.types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ResolutionRow {
  assignment_id: string;
  customer_id: string;
  class_id: string;
  class_code: string;
  class_name: string;
  assignment_version: number;
  class_version: number;
  source: string;
  effective_from: Date;
  effective_to: Date | null;
}

/**
 * The single class-resolution implementation. Both the HTTP read surface and Arena 3's
 * limit/commercial integration call this — no duplicated class logic anywhere else.
 *
 * Determinism: the live assignment per customer is unique (partial unique index), and the query
 * orders defensively (`precedence DESC, effective_from DESC, created_at DESC, id DESC`) and takes
 * exactly one row. A class is usable for resolution only when it is `enabled`, `status='ACTIVE'`,
 * `configuration_status='CONFIGURED'` and not soft-deleted; anything else resolves to `null`.
 */
@Injectable()
export class CustomerClassResolverService {
  constructor(private readonly dataSource: DataSource) {}

  async resolveInManager(
    manager: EntityManager,
    customerId: string,
    now: Date = new Date(),
  ): Promise<EffectiveCustomerClass | null> {
    const normalizedId = this.normalizeUuid(customerId);
    const rows = await manager.query<ResolutionRow[]>(
      `SELECT a.id AS assignment_id,
              a.customer_id AS customer_id,
              a.class_id AS class_id,
              c.code AS class_code,
              c.name AS class_name,
              a.version AS assignment_version,
              c.version AS class_version,
              a.source AS source,
              a.effective_from AS effective_from,
              a.effective_to AS effective_to
         FROM customer_class_assignments a
         JOIN customer_classes c ON c.id = a.class_id
        WHERE a.customer_id = $1
          AND a.is_active = TRUE
          AND a.deleted_at IS NULL
          AND a.effective_from <= $2
          AND (a.effective_to IS NULL OR $2 < a.effective_to)
          AND c.deleted_at IS NULL
          AND c.enabled = TRUE
          AND c.status = 'ACTIVE'
          AND c.configuration_status = 'CONFIGURED'
        ORDER BY a.precedence DESC, a.effective_from DESC, a.created_at DESC, a.id DESC
        LIMIT 1`,
      [normalizedId, now],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      customerId: row.customer_id,
      assignmentId: row.assignment_id,
      classId: row.class_id,
      classCode: row.class_code,
      className: row.class_name,
      assignmentVersion: Number(row.assignment_version),
      classVersion: Number(row.class_version),
      source: row.source,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
    };
  }

  /** Convenience contract for Arena 3 call sites that only need the code (e.g. segmentCodes). */
  async resolveClassCodeInManager(
    manager: EntityManager,
    customerId: string,
    now: Date = new Date(),
  ): Promise<string | null> {
    const effective = await this.resolveInManager(manager, customerId, now);
    return effective?.classCode ?? null;
  }

  /**
   * Read-only resolution outside a transaction (fresh connection, no locks held).
   *
   * Assignment rows only, by design: this is the contract Arena 3 consumes for limit SEGMENT
   * targeting and approved class pricing, and a tier default is not a committed class yet.
   */
  async resolveOuter(
    customerId: string,
    now: Date = new Date(),
  ): Promise<EffectiveCustomerClass | null> {
    return this.dataSource.transaction((manager) =>
      this.resolveInManager(manager, customerId, now),
    );
  }

  async resolveClassCodeOuter(customerId: string, now: Date = new Date()): Promise<string | null> {
    const effective = await this.resolveOuter(customerId, now);
    return effective?.classCode ?? null;
  }

  /**
   * The projection staff screens read: a live assignment first, then the APPROVED tier default for
   * the customer's verified tier — the same precedence the activation readiness projection and the
   * effective commercial configuration use.
   *
   * This is what stops one card saying "Unresolved class" while another, on the same screen, says
   * `STANDARD — Standard (TIER_DEFAULT)`. It is strictly a read: it returns a description, never an
   * assignment, so the `expectedVersion` optimistic-locking contract of `POST .../class` is
   * untouched. When neither step resolves, the answer is `null` — the genuine unresolved state.
   */
  async resolveEffectiveOuter(customerId: string, now: Date = new Date()) {
    return this.dataSource.transaction((manager) =>
      this.resolveEffectiveInManager(manager, customerId, now),
    );
  }

  async resolveEffectiveInManager(
    manager: EntityManager,
    customerId: string,
    now: Date = new Date(),
  ): Promise<CustomerClassResolution | null> {
    const assigned = await this.resolveInManager(manager, customerId, now);
    if (assigned) return this.describe(assigned, 'ASSIGNMENT');

    const normalizedId = this.normalizeUuid(customerId);
    const rows = await manager.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id = $1`,
      [normalizedId],
    );
    const verifiedTier = rows[0]?.kyc_level ?? null;
    if (!verifiedTier || !['LEVEL_1', 'LEVEL_2', 'LEVEL_3'].includes(verifiedTier)) return null;

    // `CustomerTierDefaultClassService.getApprovedDefaultForTier` applies this same APPROVED +
    // usable predicate but locks the mapping `FOR UPDATE`, which is wrong for a read-only
    // projection, so the unlocked read deliberately mirrors it. `isUsableCustomerClass` is reused
    // rather than restated, so the usability rule cannot drift.
    const mappingRows = await manager.query<
      Array<{
        mapping_status: string;
        class_id: string;
        class_code: string;
        class_name: string;
        class_version: number;
        class_status: string;
        class_enabled: boolean;
        class_configuration_status: string;
        class_deleted_at: Date | null;
      }>
    >(
      `SELECT m.status AS mapping_status, m.class_id, c.code AS class_code,
              c.name AS class_name, c.version AS class_version, c.status AS class_status,
              c.enabled AS class_enabled, c.configuration_status AS class_configuration_status,
              c.deleted_at AS class_deleted_at
         FROM customer_tier_default_classes m
         JOIN customer_classes c ON c.id = m.class_id
        WHERE m.tier = $1`,
      [verifiedTier],
    );
    const row = mappingRows[0];
    if (!row || row.mapping_status !== 'APPROVED') return null;
    if (
      !isUsableCustomerClass({
        enabled: Boolean(row.class_enabled),
        status: String(row.class_status ?? ''),
        configurationStatus: String(row.class_configuration_status ?? ''),
        deletedAt: row.class_deleted_at ?? null,
      })
    ) {
      return null;
    }
    return this.describe(
      {
        customerId: normalizedId,
        // No assignment row exists yet; activation is what commits one. Empty id/version keep the
        // distinction visible instead of inventing a row a caller could try to lock or replay.
        assignmentId: '',
        classId: row.class_id,
        classCode: row.class_code,
        className: row.class_name,
        assignmentVersion: 0,
        classVersion: Number(row.class_version),
        source: 'TIER_DEFAULT',
        effectiveFrom: new Date(0),
        effectiveTo: null,
      },
      'TIER_DEFAULT',
    );
  }

  private describe(
    effective: EffectiveCustomerClass,
    resolution: CustomerClassResolutionSource,
  ): CustomerClassResolution {
    return {
      ...effective,
      resolution,
      // REGISTRATION_DEFAULT is written by the system on registration, not chosen by a person.
      explicitStaffAssignment: ['MANUAL', 'SWITCH', 'BACKFILL'].includes(effective.source),
    };
  }

  private normalizeUuid(value: string): string {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!UUID_PATTERN.test(normalized)) {
      throw new BadRequestException('customerId must be a UUID');
    }
    return normalized.toLowerCase();
  }
}
