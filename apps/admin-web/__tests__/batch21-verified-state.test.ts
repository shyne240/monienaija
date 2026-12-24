import { validAgentDetail } from '../src/screens/authenticated/AgentNetworkScreen';
import { registryRows } from '../src/screens/authenticated/commercial-registry-contract';
import { validLedgerAccountList } from '../src/screens/authenticated/LedgerOperationsScreen';
import {
  decodeRecoveryClaims,
  validRecoveryReceipt,
} from '../src/screens/authenticated/SuperAdminRecoveryScreen';
import {
  validDiagnosticsSummary,
  validSafeRuntimeConfiguration,
} from '../src/services/notification-management-api';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const statement = (payload: Record<string, unknown>) =>
  `e30.${btoa(JSON.stringify(payload)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')}.signature`;

describe('batch21 verified state', () => {
  test('G24 reopened suspended Agent detail must verify every carried field', () => {
    const agent = {
      id: 'agent-1',
      reference: 'AGENT-1',
      status: 'SUSPENDED',
      agentClassId: 'class-1',
      businessName: null,
      createdAt: '2026-11-20T12:00:00Z',
      updatedAt: '2026-11-21T12:00:00Z',
      version: 3,
    };
    expect(validAgentDetail(agent, 'AGENT-1')).toBe(true);
    expect(validAgentDetail({ ...agent, reference: ' AGENT-1 ' }, 'agent-1')).toBe(false);
    expect(validAgentDetail({ ...agent, businessName: { name: 'x' } }, 'agent-1')).toBe(false);
    expect(validAgentDetail({ ...agent, agentClassId: 42 }, 'agent-1')).toBe(false);
    expect(validAgentDetail({ ...agent, version: 1.5 }, 'agent-1')).toBe(false);
    expect(validAgentDetail({ ...agent, updatedAt: '2026-11-19T12:00:00Z' }, 'agent-1')).toBe(
      false,
    );
    expect(validAgentDetail(agent, 'agent-2')).toBe(false);
  });

  test('P19 product editor projection rejects coerced product fields', () => {
    const product = {
      code: 'CUSTOMER_FUNDING',
      name: 'Customer funding',
      description: 'Funding',
      currency: 'NGN',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'CONFIGURED',
      version: 2,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
    };
    expect(registryRows([product], '/internal/products')).toHaveLength(1);
    expect(registryRows([{ ...product, name: 42 }], '/internal/products')).toBeNull();
    expect(registryRows([{ ...product, description: true }], '/internal/products')).toBeNull();
    expect(registryRows([{ ...product, code: 'A/B' }], '/internal/products')).toBeNull();
    expect(registryRows([{ ...product, currency: 'ngn' }], '/internal/products')).toBeNull();
    expect(
      registryRows([{ ...product, updatedAt: '2025-12-31T00:00:00Z' }], '/internal/products'),
    ).toBeNull();
  });

  test('F13 trial-balance accounts must verify before balances are shown', () => {
    const account = {
      id: 'acc-1',
      code: '1001',
      name: 'Central Settlement Asset',
      accountType: 'ASSET',
      normalBalance: 'DEBIT',
      currency: 'NGN',
      balanceMinor: '1250050',
    };
    expect(validLedgerAccountList([account], '')).toBe(true);
    expect(validLedgerAccountList([account], 'NGN')).toBe(true);
    expect(validLedgerAccountList([account], 'USD')).toBe(false);
    expect(validLedgerAccountList([{ ...account, id: ' ' }], '')).toBe(false);
    expect(validLedgerAccountList([{ ...account, normalBalance: 'debit' }], '')).toBe(false);
    expect(validLedgerAccountList([{ ...account, currency: 'naira' }], '')).toBe(false);
    expect(validLedgerAccountList([{ ...account, balanceMinor: '-0' }], '')).toBe(false);
    expect(validLedgerAccountList([account, account], '')).toBe(false);
    expect(validLedgerAccountList([{ ...account, status: '' }], '')).toBe(false);
  });

  test('W05 recovery claims are reviewed exactly as signed, never trimmed', () => {
    const claims = {
      operation: 'REVOKE_SUPER_ADMIN',
      targetPrincipalId: 'target',
      targetAssignmentReference: 'assignment',
      reason: 'test reason',
    };
    expect(decodeRecoveryClaims(statement(claims))).toEqual({
      targetPrincipalId: 'target',
      targetAssignmentReference: 'assignment',
      reason: 'test reason',
    });
    expect(
      decodeRecoveryClaims(statement({ ...claims, targetPrincipalId: ' target ' })),
    ).toBeNull();
    expect(decodeRecoveryClaims(statement({ ...claims, reason: 'bad\nreason' }))).toBeNull();
  });

  test('W05 recovery receipt must echo claims with verbatim references', () => {
    const claims = {
      targetPrincipalId: 'target',
      targetAssignmentReference: 'assignment',
      reason: 'test reason',
    };
    const receipt = {
      operation: 'REVOKE_SUPER_ADMIN',
      recoveryReference: 'ref',
      targetPrincipalId: 'target',
      targetAssignmentReference: 'assignment',
      reason: 'test reason',
      consumedBy: 'synthetic-1',
      consumedAt: '2026-10-23T00:00:00Z',
      auditReference: 'audit',
      revokedSessionCount: 1,
    };
    expect(validRecoveryReceipt(receipt, claims, 'synthetic-1')).toBe(true);
    expect(
      validRecoveryReceipt({ ...receipt, recoveryReference: ' ref ' }, claims, 'synthetic-1'),
    ).toBe(false);
    expect(
      validRecoveryReceipt({ ...receipt, consumedAt: 'Oct 23 2026' }, claims, 'synthetic-1'),
    ).toBe(false);
    expect(validRecoveryReceipt(receipt, claims, 'synthetic-2')).toBe(false);
  });

  test('N01 overview diagnostics and runtime signals must verify', () => {
    expect(
      validDiagnosticsSummary({
        status: 'degraded',
        timestamp: '2026-11-05T10:00:00.000Z',
        database: { status: 'ok' },
        migrations: { status: 'ok', appliedCount: 42 },
        reconciliation: { status: 'WARNING' },
        pendingOutbox: 4,
        components: [],
      }),
    ).toBe(true);
    expect(validDiagnosticsSummary({ pendingOutbox: -1 })).toBe(false);
    expect(validDiagnosticsSummary({ pendingOutbox: '4' })).toBe(false);
    expect(validDiagnosticsSummary({ database: { status: { ok: true } } })).toBe(false);
    expect(validDiagnosticsSummary({ timestamp: 'not-a-time' })).toBe(false);
    expect(validDiagnosticsSummary(null)).toBe(false);
    expect(
      validSafeRuntimeConfiguration({ environment: 'production', outboxRetryDelaySeconds: 30 }),
    ).toBe(true);
    expect(validSafeRuntimeConfiguration({ outboxRetryDelaySeconds: -30 })).toBe(false);
    expect(validSafeRuntimeConfiguration({ auditRetentionSeconds: '30' })).toBe(false);
    expect(validSafeRuntimeConfiguration([])).toBe(false);
  });
});
