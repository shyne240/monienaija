import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { CustomerConfigurationRecoveryPanel } from '../src/components/CustomerConfigurationRecoveryPanel';
import { ApiClient, ApiError } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ApiClient: { get: jest.fn(), post: jest.fn() },
    ApiError: actual.ApiError,
  };
});

const customerId = 'cust-recovery-test';

const incomplete = {
  customerId,
  configurationComplete: false,
  issues: [
    {
      code: 'class',
      detail: 'No effective customer class is assigned for this customer’s verified tier',
    },
    { code: 'WALLET:fee', detail: 'Wallet: no effective fee rule is configured' },
    { code: 'WALLET:DAILY_AMOUNT', detail: 'Wallet: the daily amount limit is not configured' },
  ],
  restrictionActive: true,
  otherActiveRestrictions: [],
  evaluatedAt: '2026-11-30T10:00:00.000Z',
};

const complete = {
  ...incomplete,
  configurationComplete: true,
  issues: [],
};

beforeEach(() => {
  jest.resetAllMocks();
  (ApiClient.get as jest.Mock).mockResolvedValue(complete);
});

test('an incomplete configuration names every missing fee and limit and offers no recheck', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue(incomplete);
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);

  const issues = await screen.findByTestId('c360-config-recovery-issues');
  expect(issues.textContent).toMatch(/no effective fee rule is configured/i);
  expect(issues.textContent).toMatch(/daily amount limit is not configured/i);
  expect(screen.getByTestId('c360-config-recovery-incomplete').textContent).toMatch(
    /\. They cannot send money until everything below is set\./i,
  );
  // The write is not offered while the server says the configuration is incomplete: a partial fix
  // changes nothing, so the control must not pretend it could release the customer.
  expect(screen.queryByTestId('c360-config-recovery-recheck')).toBeNull();
  expect(screen.getByTestId('c360-config-recovery-blocked-action').textContent).toMatch(
    /\. It will not remove the block until everything is set\./i,
  );
});

test('a complete configuration lets the operator run the recheck and reports the clear', async () => {
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    cleared: true,
    outcome: 'CLEARED',
  });
  const recovered = jest.fn();
  render(
    <CustomerConfigurationRecoveryPanel
      customerId={customerId}
      canRecover
      onRecovered={recovered}
    />,
  );

  expect(await screen.findByTestId('c360-config-recovery-complete')).toBeTruthy();
  fireEvent.change(screen.getByTestId('c360-config-recovery-reason'), {
    target: { value: 'Fee rule and limits configured for WALLET' },
  });
  fireEvent.click(screen.getByTestId('c360-config-recovery-recheck'));

  await waitFor(() => expect(recovered).toHaveBeenCalled());
  // The route and body carry the reason only; the actor is the authenticated session's principal.
  expect(ApiClient.post).toHaveBeenCalledWith(
    `/customers/${customerId}/configuration-recovery/recheck`,
    { reason: 'Fee rule and limits configured for WALLET' },
  );
  // Nothing is left to fix, so the card goes away.
  await waitFor(() => expect(screen.queryByTestId('c360-config-recovery')).toBeNull());
});

test('requires a reason before the recheck can be submitted', async () => {
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  const button = (await screen.findByTestId('c360-config-recovery-recheck')) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByTestId('c360-config-recovery-reason'), {
    target: { value: 'Configuration verified' },
  });
  expect(button.disabled).toBe(false);
});

test('a 409 from a recheck reports the server’s own list and keeps the restriction in force', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValueOnce(complete).mockResolvedValueOnce(incomplete);
  (ApiClient.post as jest.Mock).mockRejectedValue(
    new ApiError('still incomplete', 409, 'CONFIGURATION_STILL_INCOMPLETE', undefined, [
      { code: 'WALLET:fee', message: 'no fee' },
    ]),
  );
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  fireEvent.change(await screen.findByTestId('c360-config-recovery-reason'), {
    target: { value: 'Configuration verified' },
  });
  fireEvent.click(screen.getByTestId('c360-config-recovery-recheck'));

  await waitFor(() =>
    expect(screen.getByTestId('c360-config-recovery-error').textContent).toMatch(
      /Something is still missing, so the block stays\./i,
    ),
  );
  // The card re-reads and now shows the missing items instead of a stale "complete".
  expect((await screen.findByTestId('c360-config-recovery-issues')).textContent).toMatch(
    /daily amount limit is not configured/i,
  );
});

test('a 403 tells the operator which permission the action needs', async () => {
  (ApiClient.post as jest.Mock).mockRejectedValue(new ApiError('denied', 403, 'FORBIDDEN'));
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  fireEvent.change(await screen.findByTestId('c360-config-recovery-reason'), {
    target: { value: 'Configuration verified' },
  });
  fireEvent.click(screen.getByTestId('c360-config-recovery-recheck'));
  await waitFor(() =>
    expect(screen.getByTestId('c360-config-recovery-error').textContent).toMatch(
      /Ask someone whose role can change customer classes/i,
    ),
  );
});

test('an operator without the permission sees the action exists and whose permission it needs', async () => {
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover={false} />);
  const note = await screen.findByTestId('c360-config-recovery-unauthorized');
  expect(note.textContent).toMatch(
    /Your role cannot do this\. Once the fees and limits above are set, ask someone whose role can change customer classes to press Check again\./i,
  );
  expect(screen.queryByTestId('c360-config-recovery-recheck')).toBeNull();
  // It never claims nothing supports the customer: the control exists, this operator cannot run it.
  expect(note.textContent).not.toMatch(/No supported action/i);
});

test('another active restriction is named and explicitly left in force', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    otherActiveRestrictions: ['FROZEN'],
  });
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  const note = await screen.findByTestId('c360-config-recovery-other-restrictions');
  expect(note.textContent).toMatch(/Another block is also on this customer: frozen\./i);
  expect(note.textContent).toMatch(
    /is also blocking this customer\. Check again removes only the fees and limits block, so/i,
  );
  expect(note.textContent).toMatch(/keeps blocking transactions/i);
});

test('a malformed status payload reads as unavailable rather than as an empty, complete status', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({ configurationComplete: true });
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  expect((await screen.findByTestId('c360-config-recovery-error')).textContent).toMatch(
    /could not be loaded/i,
  );
  expect(screen.queryByTestId('c360-config-recovery-complete')).toBeNull();
  expect(screen.queryByTestId('c360-config-recovery-recheck')).toBeNull();
});

test("after the hold is cleared it confirms the clear, and states the gate's own reason instead of a cause it cannot verify", async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    otherActiveRestrictions: [],
  });
  render(
    <CustomerConfigurationRecoveryPanel
      customerId={customerId}
      canRecover
      transactionAccess={{
        outcome: 'BLOCKED',
        reason: 'Customer is not eligible for financial access',
      }}
    />,
  );
  expect((await screen.findByTestId('c360-config-recovery-state')).textContent).toMatch(
    /Nothing is blocking them here/i,
  );
  const blocked = await screen.findByTestId('c360-config-recovery-still-blocked');
  // The clear is confirmed first, so the operator knows the recheck worked...
  expect(blocked.textContent).toMatch(
    /The fees and limits block is gone, but they still cannot send money\./i,
  );
  // ...then the gate's own words, quoted, not a diagnosis the card invented.
  expect(blocked.textContent).toMatch(/Customer is not eligible for financial access/);
  // It must not claim a restriction, activation, or commercial configuration is the cause: the
  // card verified none of those, and in this case none of them is.
  expect(blocked.textContent).not.toMatch(
    /This customer is not blocked because of fees or limits\./i,
  );
  expect(blocked.textContent).not.toMatch(/staff activation is (refused|incomplete|blocked)/i);
  // With nothing outstanding it must not pretend to know a cause it cannot see.
  expect(blocked.textContent).toMatch(/cause is not shown here/i);
});

test('after the hold is cleared it names the readiness requirements that still keep the gate closed', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    otherActiveRestrictions: [],
  });
  render(
    <CustomerConfigurationRecoveryPanel
      customerId={customerId}
      canRecover
      transactionAccess={{
        outcome: 'BLOCKED',
        reason: 'Customer is not eligible for financial access',
      }}
      outstandingRequirements={[
        'Identity verified by an approved provider',
        'Wallet provisioned',
        'Staff activation complete',
      ]}
    />,
  );
  const blocked = await screen.findByTestId('c360-config-recovery-still-blocked');
  expect(blocked.textContent).toMatch(
    /The fees and limits block is gone, but they still cannot send money\./i,
  );
  expect(blocked.textContent).toMatch(/Identity verified by an approved provider/);
  expect(blocked.textContent).toMatch(/Wallet provisioned/);
  // Three labels must read as a list, not "A and B and C".
  expect(blocked.textContent).toMatch(
    /Identity verified by an approved provider, Wallet provisioned and Staff activation complete/i,
  );
  expect(blocked.textContent).toMatch(/no control for those/i);
  expect(blocked.textContent).not.toMatch(/cause is not shown here/i);
});

test('after the hold is cleared, remaining restrictions are named as the reason transactions stay blocked', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    otherActiveRestrictions: ['FROZEN'],
  });
  render(
    <CustomerConfigurationRecoveryPanel
      customerId={customerId}
      canRecover
      transactionAccess={{ outcome: 'BLOCKED', reason: 'Customer is frozen' }}
    />,
  );
  const blocked = await screen.findByTestId('c360-config-recovery-still-blocked');
  expect(blocked.textContent).toMatch(
    /The fees and limits block is gone, but they still cannot send money\./i,
  );
  expect(blocked.textContent).toMatch(/A frozen block is also on this customer\./i);
  expect(blocked.textContent).toMatch(/Only the team that put it there can remove it/i);
  // The "outstanding requirement" explanation belongs only to the no-restriction case.
  expect(screen.queryByText(/Activation readiness below/i)).toBeNull();
});

test('after the hold is cleared it says so plainly when the gate now admits the customer', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    otherActiveRestrictions: [],
  });
  render(
    <CustomerConfigurationRecoveryPanel
      customerId={customerId}
      canRecover
      transactionAccess={{ outcome: 'ALLOWED', reason: null }}
    />,
  );
  await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
  // Nothing blocks this customer, so there is nothing here to fix.
  await waitFor(() => expect(screen.queryByTestId('c360-config-recovery')).toBeNull());
  expect(screen.queryByTestId('c360-config-recovery-still-blocked')).toBeNull();
});

test('with no gate answer available it says nothing about admission at all', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...complete,
    restrictionActive: false,
    otherActiveRestrictions: [],
  });
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
  expect(screen.queryByTestId('c360-config-recovery-still-blocked')).toBeNull();
  expect(screen.queryByTestId('c360-config-recovery-admits')).toBeNull();
});
