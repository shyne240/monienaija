import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TransactionObservabilityScreen } from '../src/screens/authenticated/TransactionObservabilityScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

// Approved frame F01: "Find the originating record" on the left with the no-global-listing
// callout and directory entries; "Exact transaction lookup" on the right; the Pricing Fee
// Simulator stays on the screen as a separate tool, never as the lookup.

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));

const session = (scopes: string[]) =>
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'finance-auditor',
      sessionId: 'finance-auditor',
      audience: 'workforce-admin',
      roles: ['FINANCE_AUDITOR'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });

beforeEach(() => {
  jest.resetAllMocks();
  session(['transaction.view', 'customer.view', 'agent.view']);
  (ApiClient.get as jest.Mock).mockResolvedValue({});
});

test('the originating-record card leads with the callout and routes to permitted directories only', () => {
  const onNavigate = jest.fn();
  render(<TransactionObservabilityScreen onNavigate={onNavigate} />);
  const origin = screen.getByRole('region', { name: 'Find the originating record' });
  expect(within(origin).getByText('This trace does not browse')).toBeTruthy();
  fireEvent.click(within(origin).getByRole('button', { name: 'Customer directory' }));
  fireEvent.click(within(origin).getByRole('button', { name: 'Agent directory' }));
  expect(onNavigate.mock.calls).toEqual([['customers'], ['agents']]);
});

test('the origin card offers Transaction History as the list path and switches the same workspace', () => {
  const onOpenHistory = jest.fn();
  render(<TransactionObservabilityScreen onNavigate={jest.fn()} onOpenHistory={onOpenHistory} />);
  const origin = screen.getByRole('region', { name: 'Find the originating record' });
  fireEvent.click(within(origin).getByRole('button', { name: 'Open Transaction History' }));
  expect(onOpenHistory).toHaveBeenCalledTimes(1);
});

test('directory entries are hidden without the matching read scope, and without a handler', () => {
  session(['transaction.view']);
  const { unmount } = render(<TransactionObservabilityScreen onNavigate={jest.fn()} />);
  const origin = screen.getByRole('region', { name: 'Find the originating record' });
  expect(within(origin).queryByRole('button', { name: 'Customer directory' })).toBeNull();
  expect(within(origin).queryByRole('button', { name: 'Agent directory' })).toBeNull();
  unmount();

  session(['transaction.view', 'customer.view', 'agent.view']);
  render(<TransactionObservabilityScreen />);
  expect(
    screen
      .getByRole('region', { name: 'Find the originating record' })
      .querySelector('button'),
  ).toBeNull();
});

test('the exact lookup is its own region; the fee simulator is a separate, labelled tool', () => {
  render(<TransactionObservabilityScreen onNavigate={jest.fn()} />);
  const lookup = screen.getByRole('region', { name: 'Exact transaction lookup' });
  expect(within(lookup).getByRole('button', { name: 'Inspect known transaction' })).toBeTruthy();
  expect(within(lookup).queryByText('Pricing Fee Simulator Tool')).toBeNull();

  const fee = screen.getByRole('region', { name: 'Fee simulation' });
  expect(within(fee).getByText(/Pricing Fee Simulator Tool/)).toBeTruthy();
  expect(fee.querySelector('details')?.open).toBe(false);
  expect(within(fee).getByRole('button', { name: 'Run Simulation' })).toBeTruthy();
  expect(within(fee).queryByRole('button', { name: 'Inspect known transaction' })).toBeNull();
});

test('a read-only session still gets the lookup, with the simulator refusal visible and no simulation sent', () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'finance-auditor',
      sessionId: 'finance-auditor',
      audience: 'workforce-admin',
      roles: ['FINANCE_AUDITOR'],
      scopes: ['transaction.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: true,
    } as never,
  });
  render(<TransactionObservabilityScreen onNavigate={jest.fn()} />);
  expect(screen.getByText('This read-only session cannot run the POST simulation endpoint.')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
