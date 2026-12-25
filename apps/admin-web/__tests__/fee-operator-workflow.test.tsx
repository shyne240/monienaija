import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { feeDraft, reviewFee } from '../src/screens/authenticated/fee-operator-form';
import { FeeClassTargetField } from '../src/screens/authenticated/FeeClassTargetField';
import { FeeCatalogueField } from '../src/screens/authenticated/FeeCatalogueField';
import { FeeReferenceBoundary } from '../src/components/FeeReferenceView';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';
jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const ruleId = 'a11ca11c-0000-4000-8000-000000000001';
const row = {
  id: ruleId,
  version: 3,
  productCode: 'WALLET_TRANSFER',
  currency: 'NGN',
  effectiveFrom: '2026-12-15T11:00:04.005Z',
  effectiveTo: '2026-12-31T23:59:00.001Z',
  percentageBps: 50,
  priority: 0,
  flatFeeMinor: '0',
  vatBps: null,
  isActive: true,
};
const create = {
  ...feeDraft(),
  productCode: row.productCode,
  reason: 'Synthetic',
  effectiveFrom: row.effectiveFrom,
};
const principal = (scopes: string[], roles = ['FINANCE_PREPARER']) =>
  useAuthStore.setState({
    principal: {
      principalId: 'staff',
      sessionId: 'session',
      roles,
      scopes,
      type: 'OPERATOR',
      audience: 'workforce-admin',
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
beforeEach(() => {
  jest.resetAllMocks();
  window.history.replaceState(null, '', '/');
});

test('the reviewed PATCH omits every untouched term, including timestamps and zero values', () => {
  const d = feeDraft(row);
  expect(d).toMatchObject({
    percentageBps: '0.50',
    priority: '0',
    flatFeeMinor: '0.00',
    vatBps: '',
  });
  expect(reviewFee({ ...d, reason: 'Pause', isActive: false }, row)).toStrictEqual({
    reason: 'Pause',
    version: 3,
    isActive: false,
  });
  expect(() => reviewFee({ ...d, reason: 'No edits' }, row)).toThrow(/Change something before you send it\./i);
});
test.each([
  ['flatFeeMinor', ''],
  ['vatBps', '0.001'],
  ['percentageBps', '   '],
  ['effectiveTo', undefined],
  ['priority', '1.9'],
])('refuses an unsupported clear or inexact edit of %s', (key, value) => {
  expect(() =>
    reviewFee({ ...feeDraft(row), [key as string]: value, reason: 'Edit' }, row),
  ).toThrow();
});
test('review does not reinterpret minor units in a foreign currency, fabricate a rate or guess a zone', () => {
  expect(
    reviewFee({
      ...create,
      currency: 'USD',
      flatFeeMinor: '50',
      vatBps: '0.00',
      percentageBps: '',
    }),
  ).toStrictEqual({ ...create, currency: 'USD', flatFeeMinor: '50', vatBps: 0 });
  expect(() => reviewFee({ ...create, currency: 'USD', flatFeeMinor: '50.50' })).toThrow(
    /whole number/,
  );
  expect(() =>
    reviewFee({ ...create, flatFeeMinor: '50', effectiveFrom: '2026-12-15T12:00' }),
  ).toThrow(/The saved date could not be read\./i);
  expect(() =>
    reviewFee({ ...create, flatFeeMinor: '50', effectiveTo: create.effectiveFrom }),
  ).toThrow(/after/);
  expect(() =>
    reviewFee({ ...create, percentageBps: '1', minimumFeeMinor: '5.01', maximumFeeMinor: '5' }),
  ).toThrow(/Minimum/);
  expect(() => reviewFee({ ...create, vatBps: '0' })).toThrow(/flat fee or fee rate/);
});
test('a fee maker without customer.view uses only the contextual name/reference projection', async () => {
  principal(['fee_rule.create']);
  const choice = { name: 'Class seven', reference: 'CLASS-7', code: 'TEST_CLASS' };
  (ApiClient.get as jest.Mock).mockResolvedValue({ items: [choice], hasMore: false });
  const change = jest.fn();
  render(
    <FeeClassTargetField
      institutionId="inst-a"
      value=""
      disabled={false}
      needsChoice={false}
      onChange={change}
    />,
  );
  await screen.findByRole('option', { name: 'Class seven' });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'TEST_CLASS' } });
  expect(change).toHaveBeenCalledWith('TEST_CLASS');
  expect(ApiClient.get).toHaveBeenCalledWith(
    '/internal/fee-rules/target-options/customer-classes?institutionId=inst-a',
  );
  expect(ApiClient.get).not.toHaveBeenCalledWith('/internal/customer-classes');
});
test('a change of institution cannot keep earlier choices or offer a fallback code on refusal', async () => {
  principal(['fee_rule.create']);
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce({
      items: [{ name: 'First', reference: 'R-1', code: 'FIRST' }],
      hasMore: false,
    })
    .mockRejectedValue(new Error('Not found'));
  const props = { value: '', disabled: false, needsChoice: false, onChange: jest.fn() };
  const v = render(<FeeClassTargetField institutionId="inst-a" {...props} />);
  await screen.findByRole('option', { name: 'First' });
  v.rerender(<FeeClassTargetField institutionId="inst-b" {...props} />);
  expect(screen.queryByText('First')).toBeNull();
  await screen.findByRole('alert');
  expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
  expect(screen.queryByRole('textbox')).toBeNull();
});
test('customer.view alone is not fee maker authority and an ungranted institution directory is not queried', () => {
  principal(['customer.view']);
  render(
    <>
      <FeeClassTargetField
        institutionId=""
        value=""
        needsChoice={false}
        disabled={false}
        onChange={jest.fn()}
      />
      <FeeCatalogueField field="institutionId" value="" disabled={false} onChange={jest.fn()} />
    </>,
  );
  for (const select of screen.getAllByRole('combobox'))
    expect((select as HTMLSelectElement).disabled).toBe(true);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(ApiClient.get).not.toHaveBeenCalled();
});
test('a maker bookmark is not a new checker permission', () => {
  principal(['fee_rule.view', 'fee_rule.create']);
  window.history.replaceState(null, '', `/#fee/proposal/${ruleId}`);
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  expect(screen.getByRole('alert').textContent).toMatch(/This number is for the approver\. Having it does not let you approve\./i);
  expect(ApiClient.get).not.toHaveBeenCalled();
});
test('a saved rule bookmark does not display a row under the wrong identity', async () => {
  principal(['fee_rule.view']);
  window.history.replaceState(null, '', `/#fee/rule/${ruleId}`);
  (ApiClient.get as jest.Mock).mockResolvedValue({ ...row, id: 'different-id' });
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  await screen.findByRole('alert');
  expect(ApiClient.get).toHaveBeenCalledWith('/internal/fee-rules/' + ruleId);
  expect(screen.queryByText('0.50%')).toBeNull();
});
test('a 2xx declined decision on the referenced fee cannot become approved or applied', async () => {
  principal(['privileged:approve', 'fee_rule.create'], ['FINANCE_CONTROLLER']);
  window.history.replaceState(null, '', `/#fee/proposal/${ruleId}`);
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) =>
    url.endsWith('/presentation')
      ? {
          approvalId: ruleId,
          version: 1,
          names: { product: 'Wallet Transfer' },
          result: 'NOT_APPLIED',
        }
      : {
          id: ruleId,
          version: 1,
          status: 'REQUESTED',
          actionType: 'FEE_RULE_CREATE',
          resourceType: 'FEE_RULE',
          requesterPrincipalId: 'maker',
          policy: { requestDetails: row },
        },
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approved: false,
    reason: 'SELF_APPROVAL_FORBIDDEN',
    approval: { id: ruleId, status: 'REQUESTED' },
  });
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  await screen.findByText('Wallet Transfer');
  fireEvent.click(await screen.findByRole('button', { name: "Approve “" }));
  expect((await screen.findByRole('alert')).textContent).toContain('Decision not confirmed');
  expect(screen.queryByText(/Approved — not applied/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apply approved fee' })).toBeNull();
});

test.each(['NOT_RECORDED', 'RESTRICTED'])(
  'a consumed proposal with result %s never invents a saved-rule link',
  async (result) => {
    principal(['privileged:approve', 'fee_rule.create', 'fee_rule.view'], ['FINANCE_CONTROLLER']);
    window.history.replaceState(null, '', `/#fee/proposal/${ruleId}`);
    (ApiClient.get as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/presentation')
        ? { approvalId: ruleId, version: 3, names: { product: null }, result }
        : {
            id: ruleId,
            actionType: 'FEE_RULE_CREATE',
            resourceType: 'FEE_RULE',
            status: 'CONSUMED',
            version: 3,
            policy: { requestDetails: row },
          },
    );
    render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
    expect(
      await screen.findByText(
        result === "AMBIGUOUS"
          ? 'Your account cannot open the saved fee rule.'
          : "We could not find what was saved for this request.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Name unavailable with your current access')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open saved fee rule' })).toBeNull();
    expect(screen.getByText('WALLET_TRANSFER').closest('details')?.open).toBe(false);
  },
);

test('a saved-rule backlink comes from the authorized server result, never a supplied query string', async () => {
  principal(['fee_rule.view']);
  window.history.replaceState(null, '', `/#fee/rule/${ruleId}?proposal=${ruleId}`);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...row,
    createdByProposal: true,
    creationProposalId: null,
    names: { product: 'Wallet Transfer' },
  });
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  expect(await screen.findByText('Wallet Transfer')).toBeTruthy();
  expect(screen.queryByRole('link', { name: "Open the request" })).toBeNull();
});

test('P15 a failed saved-rule read retries in place and then shows the verified record', async () => {
  principal(['fee_rule.view']);
  window.history.replaceState(null, '', `/#fee/rule/${ruleId}`);
  (ApiClient.get as jest.Mock)
    .mockRejectedValueOnce(new Error('service unavailable'))
    .mockResolvedValueOnce({ ...row, names: { product: 'Wallet Transfer' } });
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  expect(
    await screen.findByText(/This fee reference could not be loaded in your current session/),
  ).toBeTruthy();
  expect(screen.queryByText('Wallet Transfer')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload saved record' }));
  expect(await screen.findByText('Wallet Transfer')).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledTimes(2);
});

test('P15 a 403 saved-rule read is denied with no retry and no terms shown', async () => {
  principal(['fee_rule.view']);
  window.history.replaceState(null, '', `/#fee/rule/${ruleId}`);
  (ApiClient.get as jest.Mock).mockRejectedValue(
    Object.assign(new Error('forbidden'), { status: 403 }),
  );
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  expect(await screen.findByText('You do not have access to this reference')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain("request could not be opened. Refresh and try again.");
  expect(screen.queryByRole('button', { name: 'Reload saved record' })).toBeNull();
  expect(screen.queryByText('0.50%')).toBeNull();
});

test('P15 a saved rule missing its recorded terms is unverified, never rendered', async () => {
  principal(['fee_rule.view']);
  window.history.replaceState(null, '', `/#fee/rule/${ruleId}`);
  (ApiClient.get as jest.Mock).mockResolvedValue({ id: ruleId, version: 3 });
  render(<FeeReferenceBoundary>Console</FeeReferenceBoundary>);
  expect(
    await screen.findByText(/This fee reference could not be loaded in your current session/),
  ).toBeTruthy();
  expect(screen.queryByText('Rule version 3')).toBeNull();
});

test('batch11 P04: duplicate or blank fee class choices are unverified, not selectable', async () => {
  principal(['fee_rule.create']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [
      { name: 'Class seven', reference: 'CLASS-7', code: 'TEST_CLASS' },
      { name: ' ', reference: 'CLASS-8', code: 'TEST_CLASS' },
    ],
    hasMore: false,
  });
  render(
    <FeeClassTargetField
      institutionId="inst-a"
      value=""
      disabled={false}
      needsChoice={false}
      onChange={jest.fn()}
    />,
  );
  await screen.findByRole('alert');
  expect(screen.queryByRole('option', { name: 'Class seven' })).toBeNull();
  expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
});
