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
    /Transactions stay blocked until every item below is configured/i,
  );
  // The write is not offered while the server says the configuration is incomplete: a partial fix
  // changes nothing, so the control must not pretend it could release the customer.
  expect(screen.queryByTestId('c360-config-recovery-recheck')).toBeNull();
  expect(screen.getByTestId('c360-config-recovery-blocked-action').textContent).toMatch(
    /recheck is refused while the configuration is incomplete/i,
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
  expect(screen.getByTestId('c360-config-recovery-outcome').textContent).toMatch(
    /has been cleared, and the clear is recorded against your session/i,
  );
  expect(screen.getByTestId('c360-config-recovery-state').textContent).toMatch(
    /No configuration hold/i,
  );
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
      /still incomplete, so the restriction stays in force/i,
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
      /needs the customer.manage_classes permission/i,
    ),
  );
});

test('an operator without the permission sees the action exists and whose permission it needs', async () => {
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover={false} />);
  const note = await screen.findByTestId('c360-config-recovery-unauthorized');
  expect(note.textContent).toMatch(/needs the customer.manage_classes permission/i);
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
  expect(note.textContent).toMatch(/frozen is also in force/i);
  expect(note.textContent).toMatch(/clears only the CONFIGURATION_REVIEW restriction/i);
  expect(note.textContent).toMatch(/keeps blocking transactions/i);
});

test('a malformed status payload reads as unavailable rather than as an empty, complete status', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({ configurationComplete: true });
  render(<CustomerConfigurationRecoveryPanel customerId={customerId} canRecover />);
  expect((await screen.findByTestId('c360-config-recovery-error')).textContent).toMatch(
    /unavailable/i,
  );
  expect(screen.queryByTestId('c360-config-recovery-complete')).toBeNull();
  expect(screen.queryByTestId('c360-config-recovery-recheck')).toBeNull();
});
