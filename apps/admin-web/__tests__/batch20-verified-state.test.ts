import {
  canPerformAgentLifecycle,
  hydrateApplicationForm,
  validAgentFinancialPosition,
  validAgentLifecycleReceipt,
  validAgentRecord,
  validEstateLists,
  validLifecycleReason,
  validOutlet,
  validTerminal,
} from '../src/screens/authenticated/AgentNetworkScreen';
import {
  extractClassRequirementKeys,
  verifyApplicationReceipt,
} from '../src/services/ordinary-agent-admin-api';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
  ApiError: class ApiError extends Error {},
}));

const agent = (over: Record<string, unknown> = {}) =>
  ({
    id: 'agent-20',
    reference: 'AGT-B20-01',
    status: 'ACTIVE',
    agentClassId: 'class-20',
    businessName: 'Synthetic Kiosk',
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
    version: 4,
    ...over,
  }) as never;

const outlet = (over: Record<string, unknown> = {}) =>
  ({
    id: 'outlet-20',
    agentId: 'agent-20',
    reference: 'OUT-B20-01',
    code: 'B2001',
    name: 'Synthetic outlet',
    displayName: null,
    addressLine: null,
    city: 'Abuja',
    state: 'FCT',
    country: 'NG',
    status: 'ACTIVE',
    version: 2,
    ...over,
  }) as never;

const terminal = (over: Record<string, unknown> = {}) =>
  ({
    id: 'terminal-20',
    agentId: 'agent-20',
    outletId: 'outlet-20',
    reference: 'TRM-B20-01',
    code: 'POS20',
    label: 'Front counter',
    serialNumber: 'SN-B20-01',
    status: 'ACTIVE',
    version: 1,
    ...over,
  }) as never;

const applicationReceipt = (over: Record<string, unknown> = {}) =>
  ({
    id: 'app-20',
    reference: 'APP-B20-01',
    agentClassId: 'class-20',
    status: 'DRAFT',
    applicantReference: 'AGT-B20-02',
    businessName: 'Synthetic Ventures',
    contactEmail: 'desk@example.ng',
    payload: {},
    version: 2,
    agentId: null,
    rejectionReason: null,
    createdAt: '2026-12-20T09:00:00.000Z',
    ...over,
  }) as never;

describe('batch20 verified state', () => {
  test('G04 outlets and terminals verify as one estate with unique identities', () => {
    expect(validOutlet(outlet(), 'agent-20')).toBe(true);
    expect(validOutlet(outlet({ name: '  ' }), 'agent-20')).toBe(false);
    expect(validOutlet(outlet({ code: '' }), 'agent-20')).toBe(false);
    expect(validTerminal(terminal({ serialNumber: ' SN-B20-01' }), 'agent-20')).toBe(false);
    expect(validEstateLists([outlet()], [terminal()], 'agent-20')).toBe(true);
    // Same staff-facing reference, same code in another case, same serial and a
    // terminal under an outlet outside the estate all fail closed.
    expect(
      validEstateLists(
        [outlet(), outlet({ id: 'outlet-21', code: 'OTHER' })],
        [terminal()],
        'agent-20',
      ),
    ).toBe(false);
    expect(
      validEstateLists(
        [outlet()],
        [terminal(), terminal({ id: 'terminal-21', reference: 'TRM-B20-02', code: 'pos20' })],
        'agent-20',
      ),
    ).toBe(false);
    expect(
      validEstateLists(
        [outlet()],
        [terminal(), terminal({ id: 'terminal-21', reference: 'TRM-B20-02', code: 'POS21' })],
        'agent-20',
      ),
    ).toBe(false);
    expect(validEstateLists([outlet()], [terminal({ outletId: 'outlet-99' })], 'agent-20')).toBe(
      false,
    );
  });

  test('G05 onboarding receipt echoes prepared fields and advances the version', () => {
    expect(() =>
      verifyApplicationReceipt(applicationReceipt(), {
        id: 'app-20',
        status: 'DRAFT',
        applicantReference: 'AGT-B20-02',
        agentClassId: 'class-20',
        businessName: 'Synthetic Ventures',
        contactEmail: 'desk@example.ng',
        afterVersion: 1,
      }),
    ).not.toThrow();
    // A stale recorded business name after a clear, a non-advanced version and a
    // different submitted reference are not the prepared application.
    expect(() =>
      verifyApplicationReceipt(applicationReceipt(), {
        id: 'app-20',
        status: 'DRAFT',
        businessName: null,
      }),
    ).toThrow(/We could not confirm the application\./i);
    expect(() =>
      verifyApplicationReceipt(applicationReceipt({ businessName: null }), {
        id: 'app-20',
        status: 'DRAFT',
        businessName: null,
        afterVersion: 2,
      }),
    ).toThrow(/We could not confirm the application\./i);
    expect(() =>
      verifyApplicationReceipt(applicationReceipt({ status: 'SUBMITTED' }), {
        id: 'app-20',
        reference: 'APP-B20-99',
        status: 'SUBMITTED',
      }),
    ).toThrow(/We could not confirm the application\./i);
    expect(() =>
      verifyApplicationReceipt(applicationReceipt({ payload: [] }), {
        id: 'app-20',
        status: 'DRAFT',
      }),
    ).toThrow(/We could not confirm the application\./i);
  });

  test('G05 draft hydration never coerces recorded evidence into guessed text', () => {
    const form = hydrateApplicationForm({
      id: 'app-20',
      reference: 'APP-B20-01',
      agentClassId: 'class-20',
      status: 'DRAFT',
      applicantReference: 'AGT-B20-02',
      businessName: null,
      contactEmail: null,
      payload: {
        contactPersonName: 'Synthetic Person',
        classInformation: { bvn: '22233344455', nested: { value: 'x' }, count: 3 },
        documentEvidence: { UTILITY_BILL: 'BILL-B20-01', scanned: true },
      },
      version: 2,
      agentId: null,
      rejectionReason: null,
      createdAt: '2026-12-20T09:00:00.000Z',
    } as never);
    expect(form.classInformation).toEqual({ bvn: '22233344455' });
    expect(form.documentEvidence).toEqual({ UTILITY_BILL: 'BILL-B20-01' });
    expect(extractClassRequirementKeys(['bvn', 'bad\u0001key', { key: 'cac' }])).toEqual([
      'bvn',
      'cac',
    ]);
  });

  test('G20 reopened Agent and financial position verify before presentation', () => {
    expect(validAgentRecord(agent())).toBe(true);
    expect(validAgentRecord(agent({ status: 'FUNDED' }))).toBe(false);
    expect(validAgentRecord(agent({ businessName: { name: 'x' } }))).toBe(false);
    expect(validAgentRecord(agent({ version: 0 }))).toBe(false);
    const position = {
      agentId: 'agent-20',
      currency: 'NGN',
      balanceMinor: '750000',
      availableBalanceMinor: '700000',
      walletExists: true,
      walletId: 'wallet-20',
      status: 'ACTIVE',
    };
    expect(validAgentFinancialPosition(position, 'agent-20')).toBe(true);
    expect(
      validAgentFinancialPosition({ agentId: 'agent-20', walletExists: false }, 'agent-20'),
    ).toBe(true);
    expect(
      validAgentFinancialPosition(
        { agentId: 'agent-20', walletExists: false, walletId: 'wallet-20' },
        'agent-20',
      ),
    ).toBe(false);
    expect(validAgentFinancialPosition({ ...position, balanceMinor: '7500.00' }, 'agent-20')).toBe(
      false,
    );
    expect(validAgentFinancialPosition({ ...position, currency: 'ngn' }, 'agent-20')).toBe(false);
    expect(validAgentFinancialPosition(position, 'agent-99')).toBe(false);
  });

  test('G22 lifecycle review only offers known transitions with a readable reason', () => {
    expect(canPerformAgentLifecycle('suspend', 'ACTIVE')).toBe(true);
    expect(canPerformAgentLifecycle('terminate', 'SUSPENDED')).toBe(true);
    expect(canPerformAgentLifecycle('terminate', 'TERMINATED')).toBe(false);
    expect(canPerformAgentLifecycle('terminate', 'UNKNOWN')).toBe(false);
    expect(canPerformAgentLifecycle('reactivate', 'ACTIVE')).toBe(false);
    expect(validLifecycleReason('Synthetic audit reason')).toBe(true);
    expect(validLifecycleReason('bad\u0001reason')).toBe(false);
  });

  test('G23 suspension is recorded only on a matching advanced receipt', () => {
    const current = agent() as {
      id: string;
      reference: string;
      agentClassId: string;
      version: number;
    };
    expect(
      validAgentLifecycleReceipt(
        { id: 'agent-20', reference: 'AGT-B20-01', status: 'SUSPENDED', version: 5 },
        current,
        'SUSPENDED',
      ),
    ).toBe(true);
    expect(
      validAgentLifecycleReceipt({ id: 'agent-20', status: 'SUSPENDED' }, current, 'SUSPENDED'),
    ).toBe(true);
    expect(
      validAgentLifecycleReceipt(
        { id: 'agent-20', reference: 'AGT-OTHER', status: 'SUSPENDED', version: 5 },
        current,
        'SUSPENDED',
      ),
    ).toBe(false);
    expect(
      validAgentLifecycleReceipt(
        { id: 'agent-20', status: 'SUSPENDED', version: 4 },
        current,
        'SUSPENDED',
      ),
    ).toBe(false);
    expect(
      validAgentLifecycleReceipt(
        { id: 'agent-20', status: 'ACTIVE', version: 5 },
        current,
        'SUSPENDED',
      ),
    ).toBe(false);
  });
});
