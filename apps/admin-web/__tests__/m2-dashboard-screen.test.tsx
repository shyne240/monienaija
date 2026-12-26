import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { OneSummaryCards } from '../src/components/dashboard/OneSummaryCards';
import { Layout } from '../src/screens/authenticated/Layout';
import { DashboardScreen } from '../src/screens/authenticated/DashboardScreen';
import { formatMinor } from '../src/components/dashboard/types';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn() } }));
function setPrincipal(sessionId: string, scopes: string[] = []) {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId,
      audience: 'workforce-admin',
      roles: ['SYNTHETIC'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}
const dashboard = (displayName: string) => ({
  templateKey: 'SYNTHETIC',
  displayName,
  description: 'Test provider',
  isFallback: true,
  fallbackReason: displayName,
  widgets: [],
});
function deferred() {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  jest.resetAllMocks();
  setPrincipal('one');
});

test('session change reloads dashboard and ignores an old response', async () => {
  const old = deferred();
  (ApiClient.get as jest.Mock)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(dashboard('New dashboard'));
  render(<DashboardScreen />);
  act(() => setPrincipal('two'));
  expect(await screen.findByText('Default dashboard — New dashboard')).toBeTruthy();
  await act(async () => {
    old.resolve(dashboard('Old dashboard'));
    await old.promise;
  });
  expect(screen.queryByText('Default dashboard — Old dashboard')).toBeNull();
  expect(ApiClient.get).toHaveBeenCalledTimes(2);
});
test('a malformed widget authorization cannot result in a data request or false empty state', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...dashboard('Synthetic'),
    widgets: [
      {
        widgetKey: 'transaction-summary',
        order: 1,
        displayName: 'Transactions',
        description: '',
        fetchMode: 'proxy',
        kind: 'kpi-summary',
        authorized: 'false',
      },
    ],
  });
  render(<DashboardScreen />);
  expect(await screen.findByText(/The dashboard could not be read\./i)).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Nothing has been put on your dashboard yet\. Ask the owner to choose what you see\./i)).toBeNull();
});
test('malformed fallback data produces an error rather than crashing', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    ...dashboard('Synthetic'),
    isFallback: true,
    fallbackReason: { unexpected: true },
  });
  render(<DashboardScreen />);
  expect(await screen.findByText(/The dashboard could not be read\./i)).toBeTruthy();
});
test('dashboard amounts preserve exact units and do not assume missing currency or unsafe numbers', () => {
  expect(formatMinor('900719925474099301', 'NGN')).toBe('₦9,007,199,254,740,993.01');
  expect(formatMinor('12345', 'USD')).toBe('USD 12,345 smallest units');
  expect(formatMinor(9007199254740992, 'NGN')).toBe('Amount unavailable');
  expect(formatMinor('12.5', 'NGN')).toBe('Amount unavailable');
  expect(formatMinor('123')).toBe('Amount unavailable');
});

test('the session store id changes dashboard context even when principal details are unchanged', async () => {
  const old = deferred();
  (ApiClient.get as jest.Mock)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(dashboard('Current session dashboard'));
  render(<DashboardScreen />);
  act(() => useAuthStore.setState({ sessionId: 'another-session' }));
  expect(await screen.findByText('Default dashboard — Current session dashboard')).toBeTruthy();
  await act(async () => {
    old.resolve(dashboard('Stale dashboard'));
    await old.promise;
  });
  expect(screen.queryByText('Default dashboard — Stale dashboard')).toBeNull();
});
test('dashboard configuration error offers a working retry', async () => {
  (ApiClient.get as jest.Mock)
    .mockRejectedValueOnce(new Error('Synthetic unavailable'))
    .mockResolvedValueOnce(dashboard('Recovered dashboard'));
  render(<DashboardScreen />);
  expect(await screen.findByText(/Synthetic unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry dashboard' }));
  expect(await screen.findByText('Default dashboard — Recovered dashboard')).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledTimes(2);
});
test('session scopes are available through a keyboard-operable disclosure', async () => {
  setPrincipal('one', ['test.scope']);
  (ApiClient.get as jest.Mock).mockResolvedValue(dashboard('Synthetic'));
  render(<Layout />);
  await screen.findByText('Default dashboard — Synthetic');
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
  fireEvent.click(screen.getByText("Your sign-in"));
  const disclosure = screen.getByText('Allowed scopes (1)');
  expect(disclosure.parentElement?.hasAttribute('open')).toBe(false);
  fireEvent.click(disclosure);
  expect(disclosure.parentElement?.hasAttribute('open')).toBe(true);
  expect(screen.getByText("Test scope")).toBeTruthy();
});

test.each([0, 1, 2])('summary cards use correct singular and plural for %i', async (count) => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.includes('agent-lifecycle-summary'))
      return Promise.resolve({
        byStatus: [{ status: 'ACTIVE', count }],
        pendingApplicationCount: 0,
      });
    if (url.includes('/internal/customers'))
      return Promise.resolve({
        data: count ? [{}] : [],
        page: 1,
        limit: 1,
        total: count,
        totalPages: count,
        hasPreviousPage: false,
        hasNextPage: count > 1,
      });
    return Promise.reject(new Error('not relevant'));
  });
  render(<OneSummaryCards canAgents canCustomers />);
  expect(
    await screen.findByText(`${count} active ${count === 1 ? 'agent' : 'agents'}`),
  ).toBeTruthy();
  expect(
    await screen.findByText(`${count} ${count === 1 ? 'customer' : 'customers'}`),
  ).toBeTruthy();
});
