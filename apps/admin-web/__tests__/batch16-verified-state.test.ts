import {
  activationAside,
  changeResultRows,
  changeStages,
  gateComparisonRows,
  isVerifiedEventType,
  reopenTarget,
  templateComparisonRows,
} from '../src/screens/authenticated/notification-change-review';
import {
  isSingleTokenInput,
  validSupportDisableReceipt,
  validSupportProvisioningReceipt,
  validWorkforceOverview,
} from '../src/screens/authenticated/WorkforceAdminScreen';
import {
  validWorkforceDirectoryPage,
  validWorkforcePrincipalDetail,
} from '../src/services/arena4-operations-api';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const record = (over: Record<string, unknown>) =>
  ({
    id: 'r1',
    approvalId: 'a1',
    changeType: 'EVENT_TRIGGER_CONFIG',
    eventType: 'customer.funding.approved',
    channel: 'SMS',
    summary: 's',
    status: 'PENDING_APPROVAL',
    requestedBy: 'p1',
    requestedAt: '2026-12-13T00:00:00Z',
    ...over,
  }) as never;
const catalogueEvent = (over: Record<string, unknown>) =>
  ({
    eventType: 'customer.funding.approved',
    eventEnabled: true,
    eventLocked: false,
    eventConfigurationVersion: 2,
    smsEnabled: false,
    smsLocked: false,
    smsConfigurationVersion: 3,
    emailEnabled: true,
    emailLocked: false,
    emailConfigurationVersion: 1,
    ...over,
  }) as never;
const template = (over: Record<string, unknown>) =>
  ({
    eventType: 'customer.funding.approved',
    channel: 'EMAIL',
    version: 4,
    isActive: true,
    subject: 'Old subject',
    body: 'Old body',
    ...over,
  }) as never;

describe('batch16 verified state', () => {
  test('N18 review shows every recorded proposed gate and never matches a blank event', () => {
    const rows = gateComparisonRows(
      record({ proposedSmsEnabled: true, proposedEmailEnabled: false }),
      [catalogueEvent({})],
      true,
    );
    expect(rows.map((row) => row.label)).toEqual(['SMS gate', 'EMAIL gate']);
    expect(rows[1]).toEqual({
      label: 'EMAIL gate',
      current: 'Enabled',
      proposed: 'Disabled',
      changed: true,
    });
    expect(isVerifiedEventType('customer.funding.approved')).toBe(true);
    expect(isVerifiedEventType('  ')).toBe(false);
    expect(isVerifiedEventType(undefined)).toBe(false);
    const blank = gateComparisonRows(
      record({ eventType: undefined, proposedSmsEnabled: true }),
      [catalogueEvent({ eventType: undefined })],
      true,
    );
    expect(blank[0].current).toBe('Not loaded');
  });

  test('N19 applied stage needs a verified decision time, pending conflicts surface', () => {
    const applied = changeStages(record({ status: 'APPLIED', decidedAt: 'not-a-time' }));
    expect(applied[0].detail).toMatch(/could not be verified/);
    expect(applied[1].state).toBe('Applied to saved configuration');
    const decided = changeStages(record({ status: 'APPLIED', decidedAt: '2026-12-13T01:00:00Z' }));
    expect(decided[0].detail).toBe('Decided 2026-12-13T01:00:00Z.');
    const pending = changeStages(
      record({ status: 'PENDING_APPROVAL', decidedAt: '2026-12-13T01:00:00Z' }),
    );
    expect(pending[0].detail).toMatch(/still pending/);
    expect(reopenTarget(record({ status: 'APPLIED', eventType: '' }))).toBeNull();
  });

  test('N21 email template review never matches absent event identities', () => {
    const rows = templateComparisonRows(
      record({
        changeType: 'TEMPLATE_CREATE',
        channel: 'EMAIL',
        proposedSubject: 'New subject',
        proposedBody: 'New body',
      }),
      [template({})],
      true,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].changed).toBe(true);
    const unverified = templateComparisonRows(
      record({
        changeType: 'TEMPLATE_CREATE',
        channel: 'EMAIL',
        eventType: undefined,
        proposedBody: 'New body',
      }),
      [template({ eventType: undefined })],
      true,
    );
    expect(unverified[0].current).toBe('Not loaded');
    const empty = templateComparisonRows(
      record({ changeType: 'TEMPLATE_ACTIVATE', channel: 'EMAIL' }),
      [template({})],
      true,
    );
    expect(empty).toEqual([
      {
        label: 'Proposed template',
        current: 'Active version loaded',
        proposed: 'Not in this proposal',
        changed: null,
      },
    ]);
  });

  test('N23 active email result and aside require a verified change type', () => {
    const rows = changeResultRows(
      record({ changeType: 'TEMPLATE_ACTIVATE', channel: 'EMAIL', status: 'APPLIED' }),
      [template({})],
      true,
    );
    expect(rows.find((row) => row.label === 'Active version now')?.value).toBe('Version 4');
    expect(activationAside(record({ status: 'APPLIED', changeType: 'OTHER' }))).toBeNull();
    expect(activationAside(record({ status: 'APPLIED' }))?.title).toBe('Verification');
  });

  test('W09 provisioning receipt and overview reject padded or duplicate state', () => {
    const receipt = {
      username: 'synthetic',
      supportUserId: 'id-1',
      temporaryPassword: 'synthetic-secret',
      passwordExpiresAt: '2027-01-01',
    };
    expect(validSupportProvisioningReceipt(receipt, 'Synthetic')).toBe(true);
    expect(
      validSupportProvisioningReceipt(
        { ...receipt, temporaryPassword: ' synthetic-secret ' },
        'synthetic',
      ),
    ).toBe(false);
    expect(
      validSupportProvisioningReceipt({ ...receipt, supportUserId: ' id-1' }, 'synthetic'),
    ).toBe(false);
    expect(validSupportDisableReceipt({ id: 'id-1', status: 'DISABLED' }, 'id-1')).toBe(true);
    expect(validSupportDisableReceipt({ id: 'id-1', status: 'ACTIVE' }, 'id-1')).toBe(false);
    expect(isSingleTokenInput('ada.okafor@example.local')).toBe(true);
    expect(isSingleTokenInput('ada okafor')).toBe(false);
    expect(
      validWorkforceOverview({
        activeWorkforceHeadcount: 4,
        roleDistribution: [
          { roleKey: 'SUPPORT', count: 1 },
          { roleKey: 'SUPPORT', count: 2 },
        ],
      }),
    ).toBe(false);
    expect(
      validWorkforceOverview({
        roleDistribution: [{ roleKey: ' ', count: 1 }],
      }),
    ).toBe(false);
  });

  test('W10 directory page and staff detail must echo the requested record', () => {
    const row = {
      principalId: 'staff-a',
      principalType: 'WORKFORCE',
      accountStatus: 'ACTIVE',
      roles: [{ roleKey: 'SUPPORT', status: 'ACTIVE', readOnly: false }],
      readOnlyPrincipal: false,
      institutionScope: {
        mode: 'INSTITUTIONS',
        platformFunctionGranted: false,
        active: [{ institutionId: 'inst-1', institutionName: 'Example Bank' }],
        revokedCount: 0,
      },
      activeSessionCount: 1,
      lastSeenAt: null,
      permissionCount: 2,
      privilegedPermissionCount: 1,
    };
    const page = {
      data: [row],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    };
    expect(validWorkforceDirectoryPage(page, 1, 20)).toBe(true);
    expect(validWorkforceDirectoryPage(page, 2, 20)).toBe(false);
    expect(
      validWorkforceDirectoryPage(
        {
          ...page,
          data: [
            {
              ...row,
              institutionScope: { ...row.institutionScope, mode: 'NONE' },
            },
          ],
        },
        1,
        20,
      ),
    ).toBe(false);
    expect(validWorkforceDirectoryPage({ ...page, data: [row, row], total: 2 }, 1, 20)).toBe(false);
    const detail = {
      principalId: 'staff-a',
      principalType: 'WORKFORCE',
      accountStatus: 'ACTIVE',
      roles: row.roles,
      institutionScope: row.institutionScope,
      sessions: [],
      effectivePermissions: [],
      administrativeAuthorizations: [],
      boundaries: { readOnly: true, note: 'Read-only projection.' },
    };
    expect(validWorkforcePrincipalDetail(detail, 'staff-a')).toBe(true);
    expect(validWorkforcePrincipalDetail(detail, 'staff-b')).toBe(false);
    expect(
      validWorkforcePrincipalDetail(
        { ...detail, boundaries: { readOnly: false, note: 'x' } },
        'staff-a',
      ),
    ).toBe(false);
  });
});
