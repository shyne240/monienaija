import {
  operationalStatus,
  registryRows,
  targetingScope,
  windowState,
} from '../src/screens/authenticated/commercial-registry-contract';
import { validCustomerCase, validQueueComplianceCase } from '../src/utils/compliance-case';
import {
  classifyTestSendError,
  classifyTestSendResponse,
} from '../src/screens/authenticated/notification-test-send-outcome';
import { describeDeliveryOutcome } from '../src/screens/authenticated/notification-delivery-outcome';
import { parseDeliveryDetail } from '../src/services/notification-delivery-detail';

const at = Date.parse('2026-06-01T00:00:00Z');
const window = { effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null };

test('P01/P08/P14 registry: malformed flags, windows and detail fields are not read as fact', () => {
  expect(operationalStatus({ ...window, isActive: false }, at)).toBe('Not applied: flag off');
  expect(operationalStatus({ ...window, isActive: 'yes' }, at)).toBe(
    'Not applied: active flag unavailable',
  );
  expect(operationalStatus({ ...window }, at)).toBe('Not applied: active flag unavailable');
  expect(windowState(window, Number.NaN)).toBe('Window unavailable');
  expect(
    registryRows([{ code: 'TRANSFER', status: 'ACTIVE', enabled: 'true' }], '/internal/products'),
  ).toBeNull();
  expect(
    registryRows([{ code: 'TRANSFER', status: 'LIVE', enabled: true }], '/internal/products'),
  ).toBeNull();
  expect(
    registryRows(
      [{ id: 'commission-1', currency: 'naira', isActive: true }],
      '/internal/commission-rules',
    ),
  ).toBeNull();
  expect(
    registryRows(
      [{ id: 'commission-1', currency: 'NGN', minimumCommissionMinor: { value: 1 } }],
      '/internal/commission-rules',
    ),
  ).toBeNull();
  expect(
    registryRows([{ id: 'commission-1', tiers: 'none' }], '/internal/commission-rules'),
  ).toBeNull();
  expect(
    registryRows(
      [{ id: 'commission-1', tiers: [{ upToMinor: '100' }] }],
      '/internal/commission-rules',
    ),
  ).toBeNull();
  expect(
    registryRows([{ id: 'commission-1', names: ['Wallet'] }], '/internal/commission-rules'),
  ).toBeNull();
  expect(registryRows([null as never], '/internal/products')).toBeNull();
  const valid = registryRows(
    [{ id: 'commission-1', currency: 'NGN', isActive: true, names: { product: '  ' } }],
    '/internal/commission-rules',
  );
  expect(valid?.[0].names).toEqual({
    product: null,
    agent: null,
    agentClass: null,
    aggregator: null,
  });
  expect(targetingScope({ agentId: ' agent-1 ', agentClassId: 42 }, 'commission')).toBe(
    'Targeting unavailable',
  );
  expect(targetingScope({ agentId: '   ' }, 'commission')).toBe('Targeting unavailable');
  expect(targetingScope({ agentId: 'agent-1' }, 'commission')).toBe('Agent: agent-1');
});

const complianceCase = {
  id: 'case-1',
  customerId: 'customer-1',
  caseNumber: 'CASE-1',
  category: 'KYC',
  severity: 'HIGH',
  status: 'OPEN',
  allowedNextStatuses: ['IN_REVIEW'],
  version: 1,
  openedAt: '2026-01-01T00:00:00Z',
};

test('K04 compliance case: malformed optional recorded fields fail validation', () => {
  expect(validCustomerCase(complianceCase, 'customer-1')).toBe(true);
  expect(validQueueComplianceCase(complianceCase)).toBe(true);
  expect(validCustomerCase({ ...complianceCase, customerId: '' }, '')).toBe(false);
  expect(validQueueComplianceCase({ ...complianceCase, version: 1.5 })).toBe(false);
  expect(validQueueComplianceCase({ ...complianceCase, version: 0 })).toBe(false);
  expect(validQueueComplianceCase({ ...complianceCase, openedAt: 'not-a-date' })).toBe(false);
  expect(validQueueComplianceCase({ ...complianceCase, assignedTo: { id: 'x' } })).toBe(false);
  expect(
    validQueueComplianceCase({ ...complianceCase, allowedNextStatuses: ['OPEN', 'OPEN'] }),
  ).toBe(false);
  expect(validQueueComplianceCase({ ...complianceCase, allowedNextStatuses: 'OPEN' })).toBe(false);
});

test('N11 controlled test send: only structured codes and real HTTP statuses classify', () => {
  expect(classifyTestSendError({ status: 403, message: 'READ_ONLY_PRINCIPAL' })).toEqual({
    kind: 'REFUSED_BEFORE_DISPATCH',
    code: 'READ_ONLY_PRINCIPAL',
  });
  expect(classifyTestSendError({ status: 403, message: 'some free text' })).toEqual({
    kind: 'REFUSED_BEFORE_DISPATCH',
    code: 'HTTP_403',
  });
  expect(classifyTestSendError({ status: 400.5, message: 'EMAIL_PROVIDER_DISABLED' }).kind).toBe(
    'UNCERTAIN',
  );
  expect(classifyTestSendError({ status: 99, message: 'EMAIL_PROVIDER_DISABLED' }).kind).toBe(
    'UNCERTAIN',
  );
  expect(classifyTestSendResponse({ status: 'SENT' })).toEqual({ kind: 'SENT' });
  expect(classifyTestSendResponse({ status: { nested: true } as never })).toEqual({
    kind: 'UNCERTAIN',
    reason: 'provider result missing or unrecognised after dispatch',
  });
});

const deliveryDetail = {
  delivery: { id: 'delivery-1' },
  attempts: [
    {
      attemptNumber: 1,
      status: 'SENT',
      reason: null,
      claimedAt: '2026-01-01T00:00:00Z',
      startedAt: '2026-01-01T00:00:01Z',
      finishedAt: '2026-01-01T00:00:02Z',
    },
  ],
  retry: { manualRetrySupported: false, automaticRetryState: null },
  provider: { channel: 'SMS', available: true, provider: null },
};

test('N25 delivery inspection: prototype statuses and malformed attempts are unverified', () => {
  expect(describeDeliveryOutcome('SENT').label).toBe('Accepted by provider');
  expect(describeDeliveryOutcome('constructor').label).toBe('Unrecognised status');
  expect(describeDeliveryOutcome('toString').classification).toBe('UNKNOWN');
  expect(parseDeliveryDetail(deliveryDetail)?.attempts).toHaveLength(1);
  expect(
    parseDeliveryDetail({
      ...deliveryDetail,
      attempts: [deliveryDetail.attempts[0], deliveryDetail.attempts[0]],
    }),
  ).toBeNull();
  expect(
    parseDeliveryDetail({
      ...deliveryDetail,
      attempts: [{ ...deliveryDetail.attempts[0], attemptNumber: 0 }],
    }),
  ).toBeNull();
  expect(
    parseDeliveryDetail({
      ...deliveryDetail,
      attempts: [{ ...deliveryDetail.attempts[0], status: '  ' }],
    }),
  ).toBeNull();
  expect(
    parseDeliveryDetail({
      ...deliveryDetail,
      attempts: [{ ...deliveryDetail.attempts[0], finishedAt: '2025-12-31T23:59:59Z' }],
    }),
  ).toBeNull();
  expect(parseDeliveryDetail({ ...deliveryDetail, retry: [] })).toBeNull();
});
