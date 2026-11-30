/**
 * Arena 12 — the staff registration-review projection must agree with the customer's own effective
 * commercial configuration about the class the customer will transact under.
 *
 * The Tier 2 Admin Web walkthrough against disposable PostgreSQL found the two halves of ONE HTTP
 * response contradicting each other for the same customer at the same instant:
 *
 *   effectiveConfiguration.assignedClass = { STANDARD / Standard, source: 'TIER_DEFAULT' }
 *   assignedClass / defaults.customerClass = { configured: false }   →  UI: "No class assigned"
 *
 * `CustomerActivationReadinessService` resolved a class only from a live
 * `customer_class_assignments` row. Between a KYC tier approval and the moment activation commits
 * the tier-default assignment, no such row exists — so the projection reported "no class" while
 * the approved tier default it is about to receive was already resolvable, and while Customer 360°
 * reported that same approved default.
 *
 * These are unit assertions about resolution precedence; the end-to-end agreement (Admin Web text
 * vs. runtime enforcement) is proved by `scripts/arena12-tier2-walkthrough.cjs` against disposable
 * PostgreSQL.
 */
import { CustomerActivationReadinessService } from '../src/customer-onboarding/customer-activation-readiness.service';

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const STANDARD_CLASS_ID = '6911b613-88d1-4006-b5a6-960fe8c73779';

type TierDefaultRow = {
  mapping_status: string;
  class_id: string;
  class_code: string;
  class_name: string;
  class_status: string;
  class_enabled: boolean;
  class_configuration_status: string;
  class_deleted_at: Date | null;
  class_version: number;
};

function tierDefault(overrides: Partial<TierDefaultRow> = {}): TierDefaultRow {
  return {
    mapping_status: 'APPROVED',
    class_id: STANDARD_CLASS_ID,
    class_code: 'STANDARD',
    class_name: 'Standard',
    class_status: 'ACTIVE',
    class_enabled: true,
    class_configuration_status: 'CONFIGURED',
    class_deleted_at: null,
    class_version: 3,
    ...overrides,
  };
}

/** Minimal EntityManager double: only the customer row and the tier-default mapping are read here. */
function buildService(options: {
  assignedClassCode?: string | null;
  tierDefaults?: TierDefaultRow | null;
  tierDefaultServicePresent?: boolean;
}) {
  const manager = {
    query: jest.fn((sql: string) => {
      if (/FROM customer_tier_default_classes/i.test(String(sql))) {
        return Promise.resolve(options.tierDefaults ? [options.tierDefaults] : []);
      }
      return Promise.resolve([]);
    }),
  };
  const classes = {
    resolveInManager: jest.fn(() =>
      Promise.resolve(
        options.assignedClassCode
          ? {
              customerId: CUSTOMER_ID,
              assignmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              classId: STANDARD_CLASS_ID,
              classCode: options.assignedClassCode,
              className: options.assignedClassCode,
              assignmentVersion: 2,
              classVersion: 3,
              source: 'MANUAL',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            }
          : null,
      ),
    ),
  };
  const tierDefaults = options.tierDefaultServicePresent === false ? undefined : {};

  const service = new CustomerActivationReadinessService(
    {} as never,
    classes as never,
    {} as never,
    {} as never,
    undefined,
    tierDefaults as never,
  );
  const resolve = (
    service as unknown as {
      resolveEffectiveClass: (
        manager: unknown,
        customerId: string,
        verifiedTier: string | null,
      ) => Promise<{ classCode: string; source: string } | null>;
    }
  ).resolveEffectiveClass.bind(service);
  return { manager, classes, resolve };
}

describe('CustomerActivationReadinessService — effective class resolution', () => {
  it('keeps a live assignment authoritative over the tier default', async () => {
    const { manager, resolve } = buildService({
      assignedClassCode: 'PREMIUM',
      tierDefaults: tierDefault(),
    });
    const resolved = await resolve(manager, CUSTOMER_ID, 'LEVEL_2');
    expect(resolved).toMatchObject({ classCode: 'PREMIUM', source: 'MANUAL' });
    // The tier default must not even be consulted once an assignment exists.
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('falls back to the APPROVED tier default when no assignment exists yet', async () => {
    const { manager, resolve } = buildService({
      assignedClassCode: null,
      tierDefaults: tierDefault(),
    });
    const resolved = await resolve(manager, CUSTOMER_ID, 'LEVEL_2');
    expect(resolved).toMatchObject({
      classCode: 'STANDARD',
      className: 'Standard',
      source: 'TIER_DEFAULT',
      classId: STANDARD_CLASS_ID,
    });
    // The read must be the unlocked variant: a read-only projection must never take FOR UPDATE.
    const sql = String(manager.query.mock.calls[0]?.[0] ?? '');
    expect(sql).not.toMatch(/FOR UPDATE/i);
  });

  it.each([
    ['the mapping is not approved', { mapping_status: 'PENDING_APPROVAL' }],
    ['the class is not enabled', { class_enabled: false }],
    ['the class is not ACTIVE', { class_status: 'SUSPENDED' }],
    ['the class is not CONFIGURED', { class_configuration_status: 'DRAFT' }],
    ['the class has been soft-deleted', { class_deleted_at: new Date() }],
  ])('resolves nothing when %s', async (_label, overrides) => {
    const { manager, resolve } = buildService({
      assignedClassCode: null,
      tierDefaults: tierDefault(overrides),
    });
    await expect(resolve(manager, CUSTOMER_ID, 'LEVEL_2')).resolves.toBeNull();
  });

  it('resolves nothing when no approved mapping exists for the tier', async () => {
    const { manager, resolve } = buildService({ assignedClassCode: null, tierDefaults: null });
    await expect(resolve(manager, CUSTOMER_ID, 'LEVEL_2')).resolves.toBeNull();
  });

  it('never invents a class when the tier cannot have one', async () => {
    const { manager, resolve } = buildService({
      assignedClassCode: null,
      tierDefaults: tierDefault(),
    });
    await expect(resolve(manager, CUSTOMER_ID, 'NONE')).resolves.toBeNull();
    await expect(resolve(manager, CUSTOMER_ID, null)).resolves.toBeNull();
    // A missing tier-default service is a deployment gap, not a licence to guess.
    const without = buildService({ assignedClassCode: null, tierDefaultServicePresent: false });
    await expect(without.resolve(without.manager, CUSTOMER_ID, 'LEVEL_2')).resolves.toBeNull();
  });
});
