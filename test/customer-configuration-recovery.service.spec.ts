import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { getMetadataStorage } from 'class-validator';
import { validate } from 'class-validator';
import type {
  DataSource,
  DeepPartial,
  EntityManager,
  EntityTarget,
  ObjectLiteral,
  Repository,
} from 'typeorm';

import { Customer } from '../src/customer/customer.entity';
import {
  CustomerKycLevel,
  CustomerKycStatus,
  CustomerStatus,
  CustomerType,
} from '../src/customer/customer.enums';
import { CustomerConfigurationRecoveryService } from '../src/customer-eligibility/customer-configuration-recovery.service';
import { CustomerEligibilityController } from '../src/customer-eligibility/customer-eligibility.controller';
import { CustomerEligibilityService } from '../src/customer-eligibility/customer-eligibility.service';
import { CustomerRestrictionType } from '../src/customer-eligibility/customer-eligibility.enums';
import { CustomerRestriction } from '../src/customer-eligibility/customer-restriction.entity';
import { RecheckCustomerConfigurationDto } from '../src/customer-eligibility/dto/recheck-customer-configuration.dto';
import type { CustomerEffectiveConfiguration } from '../src/customer-onboarding/customer-effective-configuration.service';
import type { AuditService } from '../src/operations/audit.service';
import type { AuthorizationService } from '../src/authorization/authorization.service';

/**
 * The recheck path is the only way an operator can release a `CONFIGURATION_REVIEW` block, so these
 * tests pin the two things that would make it dangerous if they drifted: it must never clear while
 * the configuration is still incomplete, and it must never clear anything except that one
 * restriction.
 */

const CUSTOMER_ID = '00000000-0000-4000-8000-000000000001';
const RESTRICTION_ID = '00000000-0000-4000-8000-0000000000aa';

class MemoryRepository<T extends ObjectLiteral> {
  readonly records = new Map<string, T>();

  create(input?: DeepPartial<T>): T {
    return (input ?? {}) as T;
  }

  save(entity: T): Promise<T> {
    const record = entity as Record<string, unknown>;
    record.updatedAt = new Date(3_000);
    this.records.set(String(record.id), entity);
    return Promise.resolve(entity);
  }

  findOne(options: { where?: Partial<T> }): Promise<T | null> {
    const conditions = options.where ?? {};
    return Promise.resolve(
      [...this.records.values()].find((entity) =>
        Object.entries(conditions).every(([key, expected]) => {
          const actual = (entity as Record<string, unknown>)[key];
          return actual === expected;
        }),
      ) ?? null,
    );
  }

  find(options?: { where?: Partial<T> }): Promise<T[]> {
    const conditions = options?.where ?? {};
    return Promise.resolve(
      [...this.records.values()].filter((entity) =>
        Object.entries(conditions).every(([key, expected]) => {
          const actual = (entity as Record<string, unknown>)[key];
          return actual === expected;
        }),
      ),
    );
  }
}

interface RestrictionRow {
  type: string;
  is_active: boolean;
}

class MemoryManager {
  readonly statements: Array<{ sql: string; parameters?: unknown[] }> = [];
  customerExists = true;
  /** Rows the raw restriction query in `evaluate` returns. */
  restrictionRows: RestrictionRow[] = [];

  constructor(private readonly repositories: Map<unknown, MemoryRepository<ObjectLiteral>>) {}

  query(sql: string, parameters?: unknown[]): Promise<unknown[]> {
    this.statements.push({ sql, parameters });
    if (sql.includes('FROM customers')) {
      return Promise.resolve(this.customerExists ? [{ id: CUSTOMER_ID }] : []);
    }
    if (sql.includes('FROM customer_restrictions')) {
      return Promise.resolve(this.restrictionRows);
    }
    return Promise.resolve([]);
  }

  getRepository<T extends ObjectLiteral>(target: EntityTarget<T>): Repository<T> {
    const repository = this.repositories.get(target);
    if (!repository) throw new Error('Unexpected eligibility repository');
    return repository as unknown as Repository<T>;
  }
}

class MemoryDataSource {
  readonly manager: EntityManager;

  constructor(private readonly memoryManager: MemoryManager) {
    this.manager = memoryManager as unknown as EntityManager;
  }

  transaction<T>(
    _isolationOrCallback: string | ((manager: EntityManager) => Promise<T>),
    maybeCallback?: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const callback =
      typeof _isolationOrCallback === 'function' ? _isolationOrCallback : maybeCallback;
    if (!callback) throw new Error('Missing transaction callback');
    return callback(this.manager);
  }
}

/** A complete configuration: one product with a resolved fee and all five limits. */
function completeConfiguration(overrides: Partial<CustomerEffectiveConfiguration> = {}) {
  return {
    customerId: CUSTOMER_ID,
    verifiedTier: 'LEVEL_1',
    assignedClass: {
      classCode: 'TIER_ONE',
      className: 'Tier One',
      source: 'TIER_POLICY',
      eligibleForVerifiedTier: true,
    },
    products: [
      {
        productCode: 'WALLET',
        productName: 'Wallet',
        currency: 'NGN',
        fee: { status: 'RESOLVED' as const, ruleId: 'rule-1' },
        limits: [
          'MAX_AMOUNT_PER_TX',
          'DAILY_AMOUNT',
          'WEEKLY_AMOUNT',
          'MONTHLY_AMOUNT',
          'WALLET_BALANCE_MAX',
        ].map((dimension) => ({ dimension, status: 'RESOLVED' as const })),
      },
    ],
    evaluatedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  } as unknown as CustomerEffectiveConfiguration;
}

describe('CustomerConfigurationRecoveryService', () => {
  function fixture(configuration: CustomerEffectiveConfiguration = completeConfiguration()) {
    const restrictionRepository = new MemoryRepository<CustomerRestriction>();
    const customerRepository = new MemoryRepository<Customer>();
    const repositories = new Map<unknown, MemoryRepository<ObjectLiteral>>([
      [CustomerRestriction, restrictionRepository as unknown as MemoryRepository<ObjectLiteral>],
      [Customer, customerRepository as unknown as MemoryRepository<ObjectLiteral>],
    ]);
    const memoryManager = new MemoryManager(repositories);
    const dataSource = new MemoryDataSource(memoryManager);
    const audit = { record: jest.fn().mockResolvedValue({}) };
    const evaluateInManager = jest.fn().mockResolvedValue(configuration);
    const eligibility = new CustomerEligibilityService(
      restrictionRepository as never,
      restrictionRepository as never,
      restrictionRepository as never,
      restrictionRepository as never,
      restrictionRepository as unknown as Repository<CustomerRestriction>,
      customerRepository as unknown as Repository<Customer>,
      restrictionRepository as never,
      dataSource as unknown as DataSource,
      audit as unknown as AuditService,
    );
    const service = new CustomerConfigurationRecoveryService(
      dataSource as unknown as DataSource,
      { evaluateInManager } as never,
      eligibility,
      audit as unknown as AuditService,
    );

    void customerRepository.save(
      customerRepository.create({
        id: CUSTOMER_ID,
        reference: 'recovery-customer',
        type: CustomerType.INDIVIDUAL,
        status: CustomerStatus.ACTIVE,
        kycLevel: CustomerKycLevel.LEVEL_1,
        kycStatus: CustomerKycStatus.APPROVED,
        version: 1,
        deletedAt: null,
      }),
    );

    return {
      service,
      audit,
      eligibility,
      evaluateInManager,
      statements: memoryManager.statements,
      manager: memoryManager,
      restrictionRepository,
    };
  }

  async function seedRestriction(
    testFixture: ReturnType<typeof fixture>,
    type: CustomerRestrictionType,
    isActive = true,
  ): Promise<CustomerRestriction> {
    return testFixture.restrictionRepository.save(
      testFixture.restrictionRepository.create({
        id:
          type === CustomerRestrictionType.CONFIGURATION_REVIEW
            ? RESTRICTION_ID
            : `${RESTRICTION_ID}-${type}`,
        customerId: CUSTOMER_ID,
        type,
        isActive,
        reason: `${type} fixture`,
        version: 1,
        deletedAt: null,
      } as Partial<CustomerRestriction>),
    );
  }

  function activate(testFixture: ReturnType<typeof fixture>, ...types: RestrictionRow[]) {
    testFixture.manager.restrictionRows = types;
  }

  it('reports what is missing without writing anything', async () => {
    const testFixture = fixture(
      completeConfiguration({
        assignedClass: null,
        products: [
          {
            productCode: 'WALLET',
            productName: 'Wallet',
            currency: 'NGN',
            fee: { status: 'NOT_CONFIGURED', ruleId: null },
            limits: [{ dimension: 'DAILY_AMOUNT', status: 'MISSING' }],
          },
        ],
      } as Partial<CustomerEffectiveConfiguration>),
    );
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW);
    activate(testFixture, {
      type: CustomerRestrictionType.CONFIGURATION_REVIEW,
      is_active: true,
    });

    const status = await testFixture.service.status(CUSTOMER_ID);

    expect(status.configurationComplete).toBe(false);
    expect(status.issues.map((issue) => issue.code)).toEqual([
      'class',
      'WALLET:fee',
      'WALLET:DAILY_AMOUNT',
    ]);
    expect(status.restrictionActive).toBe(true);
    expect(status.otherActiveRestrictions).toEqual([]);
    // Read-only: no audit row, no restriction write.
    expect(testFixture.audit.record).not.toHaveBeenCalled();
    expect(
      (await testFixture.restrictionRepository.findOne({ where: { id: RESTRICTION_ID } }))
        ?.isActive,
    ).toBe(true);
  });

  it('refuses to clear while the configuration is still incomplete and keeps the block in force', async () => {
    const testFixture = fixture(
      completeConfiguration({
        assignedClass: null,
      } as Partial<CustomerEffectiveConfiguration>),
    );
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW);
    activate(testFixture, {
      type: CustomerRestrictionType.CONFIGURATION_REVIEW,
      is_active: true,
    });

    await expect(
      testFixture.service.recheck(CUSTOMER_ID, { actor: 'ops-1', reason: 'Configuration fixed' }),
    ).rejects.toBeInstanceOf(ConflictException);

    const restriction = await testFixture.restrictionRepository.findOne({
      where: { id: RESTRICTION_ID },
    });
    expect(restriction?.isActive).toBe(true);
    expect(restriction?.version).toBe(1);
    // The evaluation itself is still audited, so the refusal is visible to an auditor. The audit
    // row is written inside the transaction and COMMITS — the refusal is returned, not thrown from
    // within it — so a refused recheck can never disappear from the audit trail.
    const [refusedAudit] = testFixture.audit.record.mock.calls
      .map(
        ([, command]: [
          unknown,
          { action: string; entityId: string; newValues: Record<string, unknown> },
        ]) => command,
      )
      .filter((command) => command.action === 'RECHECK_EVALUATED');
    expect(refusedAudit?.entityId).toBe(CUSTOMER_ID);
    expect(refusedAudit?.newValues).toMatchObject({
      outcome: 'REFUSED_INCOMPLETE',
      reason: 'Configuration fixed',
    });
  });

  it('surfaces the blocking issues on the 409 so the screen can say what is missing', async () => {
    const testFixture = fixture(
      completeConfiguration({
        products: [
          {
            productCode: 'WALLET',
            productName: 'Wallet',
            currency: 'NGN',
            fee: { status: 'AMBIGUOUS', ruleId: null },
            limits: [{ dimension: 'WALLET_BALANCE_MAX', status: 'MISSING' }],
          },
        ],
      } as Partial<CustomerEffectiveConfiguration>),
    );
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW);
    activate(testFixture, {
      type: CustomerRestrictionType.CONFIGURATION_REVIEW,
      is_active: true,
    });

    await expect(
      testFixture.service.recheck(CUSTOMER_ID, { actor: 'ops-1', reason: 'Configuration fixed' }),
    ).rejects.toMatchObject({
      response: {
        code: 'CONFIGURATION_STILL_INCOMPLETE',
        issues: [
          expect.objectContaining({ code: 'WALLET:fee' }),
          expect.objectContaining({ code: 'WALLET:WALLET_BALANCE_MAX' }),
        ],
      },
    });
    expect(
      (await testFixture.restrictionRepository.findOne({ where: { id: RESTRICTION_ID } }))
        ?.isActive,
    ).toBe(true);
  });

  it('clears only CONFIGURATION_REVIEW when the configuration now passes', async () => {
    const testFixture = fixture();
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW);
    activate(testFixture, {
      type: CustomerRestrictionType.CONFIGURATION_REVIEW,
      is_active: true,
    });

    const result = await testFixture.service.recheck(CUSTOMER_ID, {
      actor: 'ops-1',
      reason: 'Fee rule and limits configured',
    });

    expect(result.outcome).toBe('CLEARED');
    expect(result.cleared).toBe(true);
    expect(result.restrictionActive).toBe(false);
    expect(result.otherActiveRestrictions).toEqual([]);

    const cleared = await testFixture.restrictionRepository.findOne({
      where: { id: RESTRICTION_ID },
    });
    expect(cleared?.isActive).toBe(false);
    expect(cleared?.version).toBe(2);

    const actions = testFixture.audit.record.mock.calls.map(
      ([, command]: [unknown, { action: string; entityType: string }]) => command,
    );
    expect(actions).toContainEqual(
      expect.objectContaining({
        entityType: 'CUSTOMER_CONFIGURATION_RECOVERY',
        action: 'RECHECK_EVALUATED',
      }),
    );
    expect(actions).toContainEqual(
      expect.objectContaining({
        entityType: 'CUSTOMER_RESTRICTION',
        entityId: RESTRICTION_ID,
        action: 'CLEARED',
        actor: 'ops-1',
      }),
    );
    // Same lock the restriction write takes, so admission cannot interleave with the clear.
    expect(testFixture.statements.map((statement) => statement.sql)).toContain(
      'UPDATE customers SET updated_at = NOW() WHERE id=$1',
    );
  });

  it('leaves every other active restriction in force and reports it', async () => {
    const testFixture = fixture();
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW);
    const frozen = await seedRestriction(testFixture, CustomerRestrictionType.FROZEN);
    activate(
      testFixture,
      { type: CustomerRestrictionType.CONFIGURATION_REVIEW, is_active: true },
      { type: CustomerRestrictionType.FROZEN, is_active: true },
    );

    const result = await testFixture.service.recheck(CUSTOMER_ID, {
      actor: 'ops-1',
      reason: 'Fee rule and limits configured',
    });

    expect(result.outcome).toBe('CLEARED');
    expect(result.otherActiveRestrictions).toEqual([CustomerRestrictionType.FROZEN]);
    expect(
      (await testFixture.restrictionRepository.findOne({ where: { id: frozen.id } }))?.isActive,
    ).toBe(true);
  });

  it('reports nothing to clear when the configuration is complete but no block remains', async () => {
    const testFixture = fixture();
    await seedRestriction(testFixture, CustomerRestrictionType.CONFIGURATION_REVIEW, false);
    activate(testFixture);

    const result = await testFixture.service.recheck(CUSTOMER_ID, {
      actor: 'ops-1',
      reason: 'Configuration fixed',
    });

    expect(result.outcome).toBe('NOTHING_TO_CLEAR');
    expect(result.cleared).toBe(false);
    // No restriction clear is recorded for a row that was already released.
    expect(
      testFixture.audit.record.mock.calls.map(
        ([, command]: [unknown, { action: string }]) => command.action,
      ),
    ).not.toContain('CLEARED');
  });

  it('refuses an unknown customer, a non-UUID id, and an empty command', async () => {
    const testFixture = fixture();

    await expect(testFixture.service.status('not-a-uuid')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(testFixture.service.status(CUSTOMER_ID)).resolves.toBeDefined();

    testFixture.manager.customerExists = false;
    await expect(testFixture.service.status(CUSTOMER_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      testFixture.service.recheck(CUSTOMER_ID, { actor: 'ops-1', reason: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    testFixture.manager.customerExists = true;
    await expect(
      testFixture.service.recheck(CUSTOMER_ID, { actor: '  ', reason: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      testFixture.service.recheck(CUSTOMER_ID, { actor: 'ops-1', reason: ' ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('configuration recovery authorization', () => {
  interface ControllerFixture {
    controller: CustomerEligibilityController;
    requireFunction: jest.Mock;
    recovery: {
      status: jest.Mock;
      recheck: jest.Mock;
    };
  }

  function controllerFixture(allowedFunctions: string[]): ControllerFixture {
    const recovery = {
      status: jest.fn().mockResolvedValue({ configurationComplete: true }),
      recheck: jest.fn().mockResolvedValue({ outcome: 'CLEARED' }),
    };
    const requireFunction = jest.fn((_principal: unknown, functionCode: string) => {
      if (!allowedFunctions.includes(functionCode)) {
        return Promise.reject(new ForbiddenException('Authorization denied: FUNCTION_MISSING'));
      }
      return Promise.resolve('decision-1');
    });
    const controller = new CustomerEligibilityController(
      {} as never,
      recovery as never,
      { requireFunction } as unknown as AuthorizationService,
    );
    return { controller, requireFunction, recovery };
  }

  const operator = {
    authorizationPrincipal: {
      type: 'OPERATOR',
      principalId: '00000000-0000-4000-8000-0000000000b1',
    },
  };

  it('requires customer.manage_classes for the recheck and nothing weaker', async () => {
    const { controller, requireFunction, recovery } = controllerFixture([
      'customer.view',
      'customer.manage_classes',
    ]);
    await controller.recheckConfigurationRecovery(
      CUSTOMER_ID,
      { reason: 'Configuration fixed' },
      operator as never,
    );
    expect(requireFunction).toHaveBeenCalledWith(
      operator.authorizationPrincipal,
      'customer.manage_classes',
      'customer',
      ['OPERATOR', 'PRIVILEGED'],
    );
    // The actor recorded is what the authorization decision returned, not a body value.
    expect(recovery.recheck).toHaveBeenCalledWith(CUSTOMER_ID, {
      actor: 'decision-1',
      reason: 'Configuration fixed',
    });
  });

  it('refuses an operator who does not hold the function', async () => {
    const { controller, recovery } = controllerFixture(['customer.view']);
    await expect(
      controller.recheckConfigurationRecovery(
        CUSTOMER_ID,
        { reason: 'Configuration fixed' },
        operator as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // The refusal happens before any evaluation or write.
    expect(recovery.recheck).not.toHaveBeenCalled();
    expect(recovery.status).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller', async () => {
    const { controller, recovery } = controllerFixture(['customer.view']);
    await expect(
      controller.recheckConfigurationRecovery(
        CUSTOMER_ID,
        { reason: 'Configuration fixed' },
        {} as never,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(recovery.recheck).not.toHaveBeenCalled();
  });

  it('lets anyone who can view the customer read the recovery status', async () => {
    const { controller, recovery, requireFunction } = controllerFixture(['customer.view']);
    await controller.getConfigurationRecovery(CUSTOMER_ID, operator as never);
    expect(recovery.status).toHaveBeenCalledWith(CUSTOMER_ID);
    // The read surface never asks for the governance function the write needs.
    expect(requireFunction).toHaveBeenCalledWith(
      operator.authorizationPrincipal,
      'customer.view',
      'customer',
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    );
  });

  it('refuses a read-only principal that holds the function', async () => {
    const { controller, recovery } = controllerFixture([
      'customer.view',
      'customer.manage_classes',
    ]);
    await expect(
      controller.recheckConfigurationRecovery(CUSTOMER_ID, { reason: 'Configuration fixed' }, {
        authorizationPrincipal: {
          ...operator.authorizationPrincipal,
          readOnlyPrincipal: true,
        },
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(recovery.recheck).not.toHaveBeenCalled();
  });

  it('refuses the recovery status to a caller who cannot view the customer', async () => {
    const { controller, recovery } = controllerFixture([]);
    await expect(
      controller.getConfigurationRecovery(CUSTOMER_ID, operator as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(recovery.status).not.toHaveBeenCalled();
  });
});

describe('RecheckCustomerConfigurationDto', () => {
  it('accepts a reason and declares no restriction type or actor field at all', async () => {
    // A caller trying to aim the route at a risk restriction, or to name someone else as the actor,
    // has nothing in the DTO that reads either field: only `reason` is a declared property.
    // `whitelist` in the global ValidationPipe strips every property without a decorator, so the
    // decorated set is the whole accepted body.
    const decorated = getMetadataStorage()
      .getTargetValidationMetadatas(RecheckCustomerConfigurationDto, '', false, false)
      .map((metadata) => metadata.propertyName);
    expect([...new Set(decorated)]).toEqual(['reason']);
    expect(
      await validate(
        plainToInstance(RecheckCustomerConfigurationDto, {
          reason: 'Fee rule configured',
          type: 'FROZEN',
          actor: 'someone-else',
        }),
      ),
    ).toHaveLength(0);
  });

  it('rejects an empty or over-long reason', async () => {
    const empty = await validate(plainToInstance(RecheckCustomerConfigurationDto, { reason: '' }));
    expect(empty.map((error) => error.property)).toEqual(['reason']);

    const long = await validate(
      plainToInstance(RecheckCustomerConfigurationDto, { reason: 'b'.repeat(501) }),
    );
    expect(long.map((error) => error.property)).toEqual(['reason']);
  });
});
