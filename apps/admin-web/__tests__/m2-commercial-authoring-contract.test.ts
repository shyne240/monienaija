import {
  AUTHORING_CONTRACTS,
  AUTHORING_FIELDS,
  COMMISSION_MODELS,
  IMMUTABLE_ON_MODIFY,
  REWARD_MODELS,
  UNAUTHORED_COMMISSION_MODELS,
  UNAUTHORED_REWARD_MODELS,
  authoringActions,
  authoringPath,
  buildAuthoringPayload,
  buildModifyPayload,
  explainChangeState,
  historyActionFor,
  historyQuery,
  previewQuery,
  validateLimitAuthoringValues,
  windowState,
} from '../src/screens/authenticated/commercial-authoring-contract';
import { resolveCommercialExecutionTarget } from '../src/components/CommercialApprovalInbox';

const NOW = Date.parse('2026-03-01T12:00:00.000Z');

describe('capability matrix is grounded in the baseline routes', () => {
  test('fees, commissions and rewards expose governed authoring with real paths', () => {
    for (const domain of ['fees', 'commissions', 'rewards'] as const) {
      const contract = AUTHORING_CONTRACTS[domain];
      expect(contract.capability).toBe('GOVERNED_AUTHORING');
      expect(contract.reason).toBeNull();
      expect(contract.createPath).toMatch(/^\/internal\/[a-z-]+-rules$/);
      expect(contract.modifyPathTemplate).toContain('{id}');
      expect(contract.actions.create).toMatch(/_CREATE$/);
      expect(contract.actions.modify).toMatch(/This needs approval\. Nothing changes until then\./i);
    }
  });

  test('limit rules are GOVERNED_AUTHORING (the old BLOCKED assessment is obsolete)', () => {
    const limits = AUTHORING_CONTRACTS.limits;
    expect(limits.capability).toBe('GOVERNED_AUTHORING');
    expect(limits.reason).toBeNull();
    expect(limits.actions).toEqual({ create: 'LIMIT_RULE_CREATE', modify: 'LIMIT_RULE_UPDATE' });
    // Creation is nested under an EXISTING profile; the Studio never creates profiles.
    expect(limits.createPath).toBeNull();
    expect(limits.createPathTemplate).toBe('/internal/limit-profiles/{limitProfileCode}/rules');
    expect(limits.modifyPathTemplate).toBe('/internal/limit-rules/{id}');
    expect(limits.note).toMatch(/This adds a limit to a set of limits you already have\./i);
  });

  test('every authorable contract states what it does NOT do financially', () => {
    expect(AUTHORING_CONTRACTS.fees.note).toMatch(/This only sets the fee\. Nothing is charged now\./i);
    expect(AUTHORING_CONTRACTS.commissions.note).toMatch(/This only sets the rule\. Nothing is paid now\./i);
    expect(AUTHORING_CONTRACTS.rewards.note).toMatch(/This only sets the rule\. Nothing is paid now\./i);
    for (const contract of Object.values(AUTHORING_CONTRACTS)) {
      expect(contract.reasonRequired).toBe(true);
    }
  });
});

describe('authoring actions gate on the function the backend checks', () => {
  test('create needs the create function; modify needs the modify function', () => {
    const create = authoringActions({
      domain: 'fees',
      mode: 'create',
      scopes: ['fee_rule.create'],
      readOnlyPrincipal: false,
    });
    expect(create[0].entitled).toBe(true);

    const modifyWithCreateOnly = authoringActions({
      domain: 'fees',
      mode: 'modify',
      scopes: ['fee_rule.create'],
      readOnlyPrincipal: false,
    });
    expect(modifyWithCreateOnly[0].entitled).toBe(false);
    expect(modifyWithCreateOnly[0].unavailableReason).toContain('fee_rule.modify');
  });

  test('limits authoring is offered to a limit.modify holder', () => {
    const actions = authoringActions({
      domain: 'limits',
      mode: 'create',
      scopes: ['limit.modify', 'limit.view'],
      readOnlyPrincipal: false,
    });
    expect(actions[0].entitled).toBe(true);
    expect(actions[0].unavailableReason).toBeNull();
  });

  test('a read-only principal is refused civilly and cites the backend refusal', () => {
    const actions = authoringActions({
      domain: 'rewards',
      mode: 'create',
      scopes: ['reward_rule.create'],
      readOnlyPrincipal: true,
    });
    expect(actions[0].entitled).toBe(false);
    expect(actions[0].unavailableReason).toMatch(/\(can look, cannot change\)/i);
    expect(actions[0].unavailableReason).toMatch(/Your role can only look here\./i);
  });
});

describe('payloads match the backend maker bodies', () => {
  test('fee create emits only documented fields, keeps minor units as strings', () => {
    const payload = buildAuthoringPayload('fees', {
      productCode: ' wallet_transfer ',
      currency: 'ngn',
      flatFeeMinor: '000150',
      percentageBps: '25',
      minimumFeeMinor: '10',
      maximumFeeMinor: '5000',
      vatBps: 750,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: '10',
      isActive: true,
      reason: '  Add transfer fee  ',
    });
    expect(payload).toEqual({
      reason: 'Add transfer fee',
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      flatFeeMinor: '150',
      percentageBps: 25,
      minimumFeeMinor: '10',
      maximumFeeMinor: '5000',
      vatBps: 750,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: 10,
      isActive: true,
    });
    // No fabricated business defaults.
    expect('effectiveTo' in payload).toBe(false);
  });

  test('limit create emits the CreateLimitRuleDto body without the profile code', () => {
    const payload = buildAuthoringPayload('limits', {
      limitProfileCode: 'STANDARD',
      product: 'wallet_transfer',
      currency: 'ngn',
      dimension: 'DAILY_AMOUNT',
      direction: 'both',
      limitValueMinor: '500000',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: 10,
      isActive: true,
      reason: 'Daily cap',
    });
    expect(payload).toEqual({
      reason: 'Daily cap',
      product: 'WALLET_TRANSFER',
      currency: 'NGN',
      dimension: 'DAILY_AMOUNT',
      direction: 'BOTH',
      limitValueMinor: '500000',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: 10,
      isActive: true,
    });
    // The profile code travels in the PATH, never the body.
    expect('limitProfileCode' in payload).toBe(false);
  });

  test('a limit rule carries exactly the value its dimension requires', () => {
    const base = {
      reason: 'r',
      limitProfileCode: 'STANDARD',
      product: 'TRANSFER',
      currency: 'NGN',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
    };
    // count dimension must not carry an amount
    expect(() =>
      buildAuthoringPayload('limits', {
        ...base,
        dimension: 'DAILY_COUNT',
        limitValueMinor: '100',
        limitValueCount: 5,
      }),
    ).toThrow(/is a number of times, not an amount\./i);
    // amount dimension must not carry a count
    expect(() =>
      buildAuthoringPayload('limits', {
        ...base,
        dimension: 'DAILY_AMOUNT',
        limitValueMinor: '100',
        limitValueCount: 5,
      }),
    ).toThrow(/is an amount, not a number of times\./i);
    // and a value is mandatory
    expect(() => buildAuthoringPayload('limits', { ...base, dimension: 'DAILY_AMOUNT' })).toThrow(
      /requires a value/,
    );
    expect(
      buildAuthoringPayload('limits', { ...base, dimension: 'DAILY_COUNT', limitValueCount: 5 })
        .limitValueCount,
    ).toBe(5);
  });

  test('limit create rejects missing/invalid required fields (R8 Cases A/B/C) without inventing defaults', () => {
    // Case A: all blank + reason
    const caseA = validateLimitAuthoringValues({ reason: 'All blank', isActive: true }, 'create');
    expect(Object.keys(caseA)).toEqual([
      'limitProfileCode',
      'product',
      'currency',
      'dimension',
      'effectiveFrom',
    ]);

    // Case B: profile code + reason only
    const caseB = validateLimitAuthoringValues(
      { limitProfileCode: 'SYN_PROFILE', reason: 'Profile only', isActive: true },
      'create',
    );
    expect(Object.keys(caseB)).toEqual(['product', 'currency', 'dimension', 'effectiveFrom']);
    expect(() =>
      buildAuthoringPayload('limits', {
        limitProfileCode: 'SYN_PROFILE',
        reason: 'Profile only',
        isActive: true,
      }),
    ).toThrow(
      /Product is required.*Currency is required.*Dimension is required.*Effective from is required/s,
    );

    // Case C: profile + product + currency + dimension + amount, blank effectiveFrom
    const caseC = validateLimitAuthoringValues(
      {
        limitProfileCode: 'SYN_PROFILE',
        product: 'WALLET_TRANSFER',
        currency: 'NGN',
        dimension: 'DAILY_AMOUNT',
        limitValueMinor: '500000',
        reason: 'Missing effectiveFrom',
      },
      'create',
    );
    expect(Object.keys(caseC)).toEqual(['effectiveFrom']);

    // Invalid formats, bounds, enums, and inverted effective window
    const bad = validateLimitAuthoringValues(
      {
        limitProfileCode: 'ab',
        product: 'bad product!',
        currency: 'NG',
        dimension: 'UNKNOWN_DIM',
        direction: 'SIDEWAYS',
        channel: 'c'.repeat(31),
        limitValueMinor: '10.5',
        limitValueCount: '1.5',
        effectiveFrom: '2026-06-01T12:00:00.000Z',
        effectiveTo: '2026-06-01T12:00:00.000Z',
        priority: '100001',
        reason: '   ',
      },
      'create',
    );
    expect(bad.limitProfileCode).toMatch(/3–80 characters/);
    expect(bad.product).toMatch(/2–80 characters/);
    expect(bad.currency).toMatch(/3-letter ISO code/);
    expect(bad.dimension).toMatch(/must be one of/);
    expect(bad.direction).toMatch(/must be one of/);
    expect(bad.channel).toMatch(/30 characters or fewer/);
    expect(bad.limitValueMinor).toMatch(/Type a correct amount\./i);
    expect(bad.limitValueCount).toMatch(/integer between 0 and 1000000000/);
    expect(bad.effectiveTo).toMatch(/after Effective from/);
    expect(bad.priority).toMatch(/integer between 0 and 100000/);
    expect(bad.reason).toMatch(/Say why, in up to 500 letters\./i);

    // Explicit zero values and omitted optional fields remain valid without invented defaults
    const validMinimal = buildAuthoringPayload('limits', {
      limitProfileCode: 'standard',
      product: 'transfer',
      currency: 'ngn',
      dimension: 'DAILY_COUNT',
      limitValueCount: 0,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: 0,
      reason: 'Explicit zero daily count cap',
    });
    expect(validMinimal).toEqual({
      reason: 'Explicit zero daily count cap',
      product: 'TRANSFER',
      currency: 'NGN',
      dimension: 'DAILY_COUNT',
      limitValueCount: 0,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      priority: 0,
    });
    for (const omitted of ['limitProfileCode', 'direction', 'channel', 'effectiveTo', 'isActive']) {
      expect(omitted in validMinimal).toBe(false);
    }

    // Dual-error feedback when count dimension receives amount only (or vice versa)
    const countWithAmountOnly = validateLimitAuthoringValues(
      {
        limitProfileCode: 'STANDARD',
        product: 'TRANSFER',
        currency: 'NGN',
        dimension: 'DAILY_COUNT',
        limitValueMinor: '100',
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        reason: 'Wrong value field',
      },
      'create',
    );
    expect(countWithAmountOnly.limitValueMinor).toMatch(/is a number of times, not an amount\./i);
    expect(countWithAmountOnly.limitValueCount).toMatch(/requires a value/);
  });

  test('limit modify preserves valid partial modifications and unlimited rules', () => {
    // Omitted required-on-create fields stay untouched on partial modify
    const partial = buildModifyPayload('limits', { reason: 'Raise priority only', priority: 20 }, 4);
    expect(partial).toEqual({ reason: 'Raise priority only', priority: 20, version: 4 });
    expect('limitProfileCode' in partial).toBe(false);

    // Explicitly clearing or corrupting supplied mutable fields is rejected
    const badModify = validateLimitAuthoringValues(
      { product: '   ', currency: '12', channel: 'x'.repeat(31), reason: 'Bad partial' },
      'modify',
    );
    expect(badModify.product).toMatch(/Product is required/);
    expect(badModify.currency).toMatch(/3-letter ISO code/);
    expect(badModify.channel).toMatch(/30 characters or fewer/);

    // Unlimited rules omit value fields and reject MIN_AMOUNT_PER_TX or value fields
    expect(
      validateLimitAuthoringValues(
        { dimension: 'DAILY_AMOUNT', isUnlimited: true, reason: 'Keep unlimited' },
        'modify',
      ),
    ).toEqual({});
    const badUnlimited = validateLimitAuthoringValues(
      {
        dimension: 'MIN_AMOUNT_PER_TX',
        isUnlimited: true,
        limitValueMinor: '100',
        reason: 'Invalid unlimited',
      },
      'modify',
    );
    expect(badUnlimited.dimension).toMatch(/The smallest transfer cannot be “no limit”\./i);
    expect(badUnlimited.limitValueMinor).toMatch(/is a number of times, not an amount\./i);
  });

  test('commission create carries targeting only when provided', () => {
    const payload = buildAuthoringPayload('commissions', {
      reason: 'Agent commission',
      productCode: 'CASH_OUT',
      currency: 'NGN',
      recipientType: 'agent',
      calculationModel: 'percentage',
      calculationBasis: 'fee',
      percentageBps: 50,
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      isActive: true,
    });
    expect(payload.recipientType).toBe("One agent");
    expect(payload.calculationModel).toBe('PERCENTAGE');
    expect('agentId' in payload).toBe(false);
    expect('agentClassId' in payload).toBe(false);
  });

  test('reward create never emits a credit or an execution instruction', () => {
    const payload = buildAuthoringPayload('rewards', {
      reason: 'Campaign bonus',
      productCode: 'AIRTIME',
      currency: 'NGN',
      beneficiaryType: 'customer',
      rewardType: 'cashback',
      calculationModel: 'fixed',
      calculationBasis: 'principal',
      flatRewardMinor: '5000',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      isActive: true,
    });
    expect(payload.beneficiaryType).toBe("One customer");
    expect(payload.rewardType).toBe('CASHBACK');
    expect(JSON.stringify(payload)).not.toMatch(/credit|settle|post|wallet/i);
  });

  test('the model enums mirror the backend and exclude TIERED from the form', () => {
    for (const model of UNAUTHORED_COMMISSION_MODELS)
      expect(COMMISSION_MODELS).not.toContain(model);
    for (const model of UNAUTHORED_REWARD_MODELS) expect(REWARD_MODELS).not.toContain(model);
    const field = AUTHORING_FIELDS.commissions.find((f) => f.key === 'calculationModel');
    expect(field?.options).toBe(COMMISSION_MODELS);
    expect(field?.hint).toMatch(/For amounts by range, use New on the list instead\./i);
    expect(field?.hint).toMatch(/For amounts by range, use New on the list instead\./i);
  });

  test('a missing or oversized reason is refused before any call is made', () => {
    expect(() => buildAuthoringPayload('fees', { productCode: 'X', currency: 'NGN' })).toThrow(
      /Say why, in up to 500 letters\./i,
    );
    expect(() =>
      buildAuthoringPayload('fees', { reason: 'x'.repeat(501), currency: 'NGN' }),
    ).toThrow(/Say why, in up to 500 letters\./i);
  });

  test('non-integer money and out-of-range integers are refused, not coerced', () => {
    const base = { reason: 'r', currency: 'NGN', productCode: 'P' };
    expect(() => buildAuthoringPayload('fees', { ...base, flatFeeMinor: '10.5' })).toThrow(
      /Type a correct amount\./i,
    );
    expect(() => buildAuthoringPayload('fees', { ...base, percentageBps: 10001 })).toThrow(
      /between 0 and 10000/,
    );
    expect(() => buildAuthoringPayload('fees', { ...base, effectiveFrom: 'not-a-date' })).toThrow(
      /valid date\/time/,
    );
  });

  test('an explicit zero fee survives as a configured rule', () => {
    const payload = buildAuthoringPayload('fees', {
      reason: 'Free transfer window',
      productCode: 'TRANSFER',
      currency: 'NGN',
      flatFeeMinor: '0',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
    });
    expect(payload.flatFeeMinor).toBe('0');
  });

  test('product create refuses blank and incomplete payloads without inventing defaults', () => {
    // Reason-only payload (Arena21 F1 repro) must fail on all 7 required product fields.
    expect(() => buildAuthoringPayload('products', { reason: 'Reason only' })).toThrow(
      /Product code is required.*Product name is required.*Domain is required.*Currency is required.*Product scope is required.*Lifecycle status is required.*Configuration status is required/s,
    );

    // Invalid shapes and out-of-enum values must fail explicitly.
    expect(() =>
      buildAuthoringPayload('products', {
        code: 'ab-1',
        name: 'x'.repeat(161),
        domain: 'UNKNOWN',
        currency: 'NG',
        productScope: 'V9',
        status: 'PENDING',
        configurationStatus: 'PARTIAL',
        reason: '',
      }),
    ).toThrow(
      /Product code must be 3–80 characters.*Product name must be 160 characters or fewer.*Domain must be one of.*Currency must be a 3-letter ISO code.*Product scope must be one of.*Lifecycle status must be one of.*Configuration status must be one of.*reason of 1–500 characters/s,
    );

    // Complete product create emits exact chosen values and never fabricates enabled or description.
    const payload = buildAuthoringPayload('products', {
      code: ' syn_new_prod ',
      name: ' Synthetic Product ',
      domain: 'customer',
      currency: 'ngn',
      productScope: 'v1',
      status: 'disabled',
      configurationStatus: 'not_configured',
      reason: '  Create synthetic catalogue entry  ',
    });
    expect(payload).toEqual({
      reason: 'Create synthetic catalogue entry',
      code: 'SYN_NEW_PROD',
      name: 'Synthetic Product',
      domain: 'CUSTOMER',
      currency: 'NGN',
      productScope: 'V1',
      status: 'DISABLED',
      configurationStatus: 'NOT_CONFIGURED',
    });
    expect('enabled' in payload).toBe(false);
    expect('description' in payload).toBe(false);
  });

  test('product modify validates provided mutable fields while allowing partial updates', () => {
    const partial = buildModifyPayload(
      'products',
      {
        description: 'Updated description only',
        reason: 'Copy refinement',
        code: 'TRANSFER',
        currency: 'NGN',
        productScope: 'V1',
      },
      4,
    );
    expect(partial).toEqual({
      reason: 'Copy refinement',
      description: 'Updated description only',
      version: 4,
    });
    for (const key of IMMUTABLE_ON_MODIFY.products) expect(key in partial).toBe(false);

    expect(() =>
      buildModifyPayload(
        'products',
        { name: '   ', domain: 'INVALID', reason: 'Bad update' },
        4,
      ),
    ).toThrow(/Product name is required.*Domain must be one of/s);
  });
});

describe('modify payloads strip identity and bind the loaded version', () => {
  test('fee modify drops product/currency/effectiveFrom and adds version', () => {
    const payload = buildModifyPayload(
      'fees',
      {
        reason: 'Raise the cap',
        productCode: 'TRANSFER',
        currency: 'NGN',
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        maximumFeeMinor: '9000',
        priority: 20,
        isActive: true,
      },
      7,
    );
    expect(payload.version).toBe(7);
    expect(payload.maximumFeeMinor).toBe('9000');
    for (const key of IMMUTABLE_ON_MODIFY.fees) expect(key in payload).toBe(false);
  });

  test('limit modify keeps the mutable fields and binds the version', () => {
    const payload = buildModifyPayload(
      'limits',
      {
        reason: 'Raise the daily cap',
        limitProfileCode: 'STANDARD',
        product: 'TRANSFER',
        currency: 'NGN',
        dimension: 'DAILY_AMOUNT',
        limitValueMinor: '900000',
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        priority: 10,
        isActive: true,
      },
      4,
    );
    expect(payload.version).toBe(4);
    expect(payload.limitValueMinor).toBe('900000');
    // The owning profile is identity and must not be resent.
    expect('limitProfileCode' in payload).toBe(false);
  });

  test('every immutable key of an authorable domain is a field the form shows', () => {
    for (const domain of ['fees', 'commissions', 'rewards', 'limits'] as const) {
      const shown = new Set(AUTHORING_FIELDS[domain].map((field) => field.key));
      expect(IMMUTABLE_ON_MODIFY[domain].length).toBeGreaterThan(0);
      for (const key of IMMUTABLE_ON_MODIFY[domain]) expect(shown.has(key)).toBe(true);
    }
  });
});

describe('authoring paths resolve from the contracts', () => {
  test('limit creation interpolates the profile code into the path', () => {
    expect(authoringPath('limits', 'create', null, { limitProfileCode: 'standard tier' })).toBe(
      '/internal/limit-profiles/STANDARD%20TIER/rules',
    );
    expect(() => authoringPath('limits', 'create', null, {})).toThrow(/Choose a set of limits first\./i);
  });

  test('modify requires a readable id', () => {
    expect(authoringPath('fees', 'modify', { id: 'fee-1' })).toBe('/internal/fee-rules/fee-1');
    expect(() => authoringPath('fees', 'modify', {})).toThrow(/This one cannot be changed because it could not be read\./i);
  });

  test('create paths for flat resources are used verbatim', () => {
    expect(authoringPath('fees', 'create')).toBe('/internal/fee-rules');
    expect(authoringPath('rewards', 'create')).toBe('/internal/reward-rules');
  });
});

describe('open-ended effective windows (API contract alignment)', () => {
  test('an empty Effective-until emits no effectiveTo key at all (open-ended), never null or a fabricated date', () => {
    const payload = buildAuthoringPayload('fees', {
      reason: 'Open-ended wallet transfer fee',
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      flatFeeMinor: '100',
      percentageBps: 0,
      vatBps: 0,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveTo: '',
      priority: 100,
      isActive: true,
    });
    expect('effectiveTo' in payload).toBe(false);
    expect(payload.effectiveFrom).toBe('2026-01-01T00:00:00.000Z');
  });

  test('an omitted Effective-until is likewise open-ended, and an explicit date is a real ISO instant', () => {
    const base = {
      reason: 'Window check',
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      flatFeeMinor: '100',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      priority: 10,
    };
    const openEnded = buildAuthoringPayload('fees', base);
    expect('effectiveTo' in openEnded).toBe(false);

    const bounded = buildAuthoringPayload('fees', {
      ...base,
      effectiveTo: '2026-06-30T00:00:00.000Z',
    });
    expect(bounded.effectiveTo).toBe('2026-06-30T00:00:00.000Z');
  });

  test('an unparseable Effective-until is a local validation error, not a payload the checker approves', () => {
    expect(() =>
      buildAuthoringPayload('fees', {
        reason: 'Bad window',
        productCode: 'WALLET_TRANSFER',
        currency: 'NGN',
        flatFeeMinor: '100',
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveTo: 'not-a-date',
        priority: 10,
      }),
    ).toThrow(/valid date/i);
  });

  test('a modify with open-ended Effective-until sends no effectiveTo, so the approved payload stays byte-identical', () => {
    const payload = buildModifyPayload(
      'fees',
      {
        reason: 'Keep it open-ended',
        flatFeeMinor: '120',
        effectiveTo: '',
        priority: 20,
        isActive: true,
      },
      3,
    );
    expect(payload.version).toBe(3);
    expect('effectiveTo' in payload).toBe(false);
  });

  test('the approval inbox replays exactly the approved requestDetails for execution', () => {
    const item = {
      id: 'approval-1',
      actionType: 'FEE_RULE_CREATE',
      resourceType: 'FEE_RULE',
      resourceId: null,
      requesterPrincipalId: 'maker-1',
      approvedBy: 'checker-1',
      approvalScope: 'fee_rule.create',
      policy: {
        requestDetails: {
          productCode: 'WALLET_TRANSFER',
          currency: 'NGN',
          flatFeeMinor: '100',
          percentageBps: 0,
          vatBps: 0,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          priority: 100,
          isActive: true,
          reason: 'Open-ended wallet transfer fee',
        },
      },
      status: 'APPROVED',
      requestedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:10:00.000Z',
      approvedAt: '2026-01-01T00:01:00.000Z',
      rejectedAt: null,
      consumedAt: null,
      version: 2,
    };
    const target = resolveCommercialExecutionTarget(item);
    expect(target).not.toBeNull();
    expect(target!.path).toBe('/internal/fee-rules/changes/approval-1/execute-create');
    expect('effectiveTo' in target!.body).toBe(false);
    expect(target!.body).toMatchObject({
      productCode: 'WALLET_TRANSFER',
      flatFeeMinor: '100',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
  });
});

describe('change-state explanation separates proposed, approved and effective', () => {
  const base = { effectiveFrom: null, effectiveTo: null, isActive: null, now: NOW };

  test('approval lifecycle states', () => {
    expect(explainChangeState({ ...base, approvalStatus: 'REQUESTED' }).state).toBe('PROPOSED');
    expect(explainChangeState({ ...base, approvalStatus: 'APPROVED' }).state).toBe(
      'APPROVED_NOT_APPLIED',
    );
    expect(explainChangeState({ ...base, approvalStatus: 'REJECTED' }).state).toBe("Refused");
    expect(explainChangeState({ ...base, approvalStatus: 'EXPIRED' }).state).toBe("Expired");
  });

  test('a proposal states it governs nothing yet', () => {
    expect(explainChangeState({ ...base, approvalStatus: 'REQUESTED' }).detail).toMatch(
      /Waiting for a finance controller\. Nothing has changed yet\./i,
    );
  });

  test('approval alone is described as not applied', () => {
    expect(explainChangeState({ ...base, approvalStatus: 'APPROVED' }).detail).toMatch(
      /Approved, but not in use yet\. Someone has to put it into use\./i,
    );
  });

  test('effective windows are inclusive at the start and exclusive at the end', () => {
    expect(
      explainChangeState({
        approvalStatus: 'CONSUMED',
        effectiveFrom: '2026-03-01T12:00:00.000Z',
        effectiveTo: null,
        isActive: true,
        now: NOW,
      }).state,
    ).toBe('CONSUMED_APPLIED');
    expect(
      explainChangeState({
        approvalStatus: 'CONSUMED',
        effectiveFrom: '2026-03-01T12:00:00.001Z',
        effectiveTo: null,
        isActive: true,
        now: NOW,
      }).state,
    ).toBe('APPLIED_PENDING_WINDOW');
    expect(
      explainChangeState({
        approvalStatus: 'CONSUMED',
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveTo: '2026-03-01T12:00:00.000Z',
        isActive: true,
        now: NOW,
      }).state,
    ).toBe('ENDED');
  });

  test('an inactive applied rule is not described as governing', () => {
    const inactive = explainChangeState({
      approvalStatus: 'CONSUMED',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveTo: null,
      isActive: false,
      now: NOW,
    });
    expect(inactive.headline).toBe("Approved, switched off");
    expect(inactive.detail).toMatch(/Approved, but it is switched off, so it does nothing\./i);
  });

  test('windowState reads the loaded-at instant, not the browser clock', () => {
    expect(windowState({ isActive: true, effectiveFrom: '2026-03-01T11:00:00.000Z' }, NOW)).toBe(
      "IN USE NOW",
    );
    expect(windowState({ isActive: true, effectiveFrom: '2026-03-01T13:00:00.000Z' }, NOW)).toBe(
      'SCHEDULED',
    );
    expect(
      windowState(
        {
          isActive: true,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveTo: '2026-03-01T11:59:59.000Z',
        },
        NOW,
      ),
    ).toBe('ENDED');
    expect(windowState({ isActive: false, effectiveFrom: '2026-01-01T00:00:00.000Z' }, NOW)).toBe(
      "Not active",
    );
    expect(windowState({ isActive: true }, NOW)).toBe("Not active");
  });
});

describe('query construction omits blanks and upper-cases codes', () => {
  test('preview query carries only supplied values', () => {
    const query = previewQuery({
      productCode: 'wallet_transfer',
      currency: 'ngn',
      principalType: 'CUSTOMER',
      direction: 'OUTGOING',
      amountMinor: '250000',
      principalId: '   ',
      institutionId: '',
    });
    expect(query.startsWith('/internal/commercial-configuration/effective-preview?')).toBe(true);
    const params = new URLSearchParams(query.split('?')[1]);
    expect(params.get('productCode')).toBe('WALLET_TRANSFER');
    expect(params.get('currency')).toBe('NGN');
    expect(params.get('amountMinor')).toBe('250000');
    expect(params.has('principalId')).toBe(false);
    expect(params.has('institutionId')).toBe(false);
  });

  test('history query is scoped to one action and one resource', () => {
    const query = historyQuery('LIMIT_RULE_UPDATE', 'limit-1');
    const params = new URLSearchParams(query.split('?')[1]);
    expect(query.startsWith('/internal/commercial-configuration/change-history?')).toBe(true);
    expect(params.get('actionType')).toBe('LIMIT_RULE_UPDATE');
    expect(params.get('resourceId')).toBe('limit-1');
  });

  test('historyActionFor maps each domain to its governed action', () => {
    expect(historyActionFor('fees', 'create')).toBe('FEE_RULE_CREATE');
    expect(historyActionFor('fees', 'modify')).toBe('FEE_RULE_MODIFY');
    expect(historyActionFor('commissions', 'modify')).toBe('COMMISSION_RULE_MODIFY');
    expect(historyActionFor('rewards', 'create')).toBe('REWARD_RULE_CREATE');
    expect(historyActionFor('limits', 'modify')).toBe('LIMIT_RULE_UPDATE');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
// Phase 2 completion — fee-rule targeting is offered where the backend contract supports it.
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('fee-rule targeting is authored, never silently dropped', () => {
  /**
   * The backend's `FeeRuleCreateBody` accepts exactly these three targeting dimensions. The
   * operator must be able to express them; otherwise a targeted rule could only be authored
   * through the API, and the Studio would be unable to explain why a rule did not apply.
   */
  const TARGETING = ['customerClassCode', 'agentClassId', 'institutionId'] as const;

  test('the created fee rule carries every targeting dimension the operator supplied', () => {
    const payload = buildAuthoringPayload('fees', {
      productCode: 'transfer',
      currency: 'ngn',
      percentageBps: '250',
      customerClassCode: 'premium',
      agentClassId: '11111111-1111-4111-8111-111111111111',
      institutionId: '22222222-2222-4222-8222-222222222222',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      reason: 'Targeted pricing for the Premium class of service',
    });

    expect(payload.customerClassCode).toBe('PREMIUM');
    expect(payload.agentClassId).toBe('11111111-1111-4111-8111-111111111111');
    expect(payload.institutionId).toBe('22222222-2222-4222-8222-222222222222');
    expect(payload.percentageBps).toBe(250);
  });

  test('a blank target is omitted rather than sent as an empty string', () => {
    const payload = buildAuthoringPayload('fees', {
      productCode: 'transfer',
      currency: 'NGN',
      percentageBps: '100',
      customerClassCode: '   ',
      agentClassId: '',
      institutionId: '',
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      reason: 'Untargeted pricing for every customer class',
    });

    for (const key of TARGETING) expect(key in payload).toBe(false);
  });

  test('every targeting field is offered on the create form and declared immutable on modify', () => {
    const shown = new Set(AUTHORING_FIELDS.fees.map((field) => field.key));
    for (const key of TARGETING) expect(shown.has(key)).toBe(true);

    // `FeeRuleUpdateBody` accepts none of them, so they must never appear in a modify payload.
    for (const key of TARGETING) expect(IMMUTABLE_ON_MODIFY.fees).toContain(key);

    const payload = buildModifyPayload(
      'fees',
      {
        percentageBps: '300',
        reason: 'Superseding rate for the same definition',
      },
      2,
    );
    for (const key of TARGETING) expect(key in payload).toBe(false);
  });

  test('the contract names exactly the targeting dimensions the Studio exposes', () => {
    expect(AUTHORING_CONTRACTS.fees.targetingKeys).toEqual([...TARGETING]);
    // Domains whose create DTO has no targeting claim none.
    expect(AUTHORING_CONTRACTS.limits.targetingKeys).toBeUndefined();
  });
});
