import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CommercialRulesScreen } from '../src/screens/authenticated/CommercialRulesScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

function session(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'p16',
    sessionId: 'p16',
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'p16',
      audience: 'workforce-admin',
      roles: ['FINANCE_CONTROLLER'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

const page = (data: object[]) => ({
  data,
  total: data.length,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasNextPage: false,
});

const profile = {
  code: 'CUSTOMER_STD',
  name: 'Customer standard',
  description: null,
  kind: 'CUSTOMER',
  status: 'ACTIVE',
  enabled: true,
  configurationStatus: 'CONFIGURED',
  version: 3,
};

beforeEach(() => jest.clearAllMocks());

test('a new profile starts NOT_CONFIGURED and the review shows only what the operator changed', async () => {
  session(['limit.view', 'limit.modify']);
  (ApiClient.get as jest.Mock).mockResolvedValue(page([]));
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create limit profile' }));

  expect((screen.getByLabelText('Limit profile configuration status') as HTMLSelectElement).value).toBe(
    'NOT_CONFIGURED',
  );
  expect((screen.getByRole('button', { name: 'Create profile' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Limit profile code'), { target: { value: 'cust_vip' } });
  fireEvent.change(screen.getByLabelText('Limit profile name'), { target: { value: 'Customer VIP' } });
  expect((screen.getByRole('button', { name: 'Create profile' }) as HTMLButtonElement).disabled).toBe(false);
  const review = screen.getByRole('region', { name: 'Changes to save' });
  expect(review.textContent).toContain('Profile code: CUST_VIP');
  expect(review.textContent).toContain('Profile name: Customer VIP');
  expect(review.textContent).not.toContain('Configuration status');
});

test('a code outside the backend format blocks Create and names the exact rule', async () => {
  session(['limit.view', 'limit.modify']);
  (ApiClient.get as jest.Mock).mockResolvedValue(page([]));
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create limit profile' }));
  fireEvent.change(screen.getByLabelText('Limit profile code'), { target: { value: 'a-b' } });
  fireEvent.change(screen.getByLabelText('Limit profile name'), { target: { value: 'X' } });
  expect(screen.getByText(/Use 3–80 capital letters, digits or underscores/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Create profile' }) as HTMLButtonElement).disabled).toBe(true);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('closing with unsaved edits asks before discarding them', async () => {
  session(['limit.view', 'limit.modify']);
  (ApiClient.get as jest.Mock).mockResolvedValue(page([profile]));
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByText('View details'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit limit profile' }));
  fireEvent.change(screen.getByLabelText('Limit profile name'), { target: { value: 'Renamed' } });
  const closes = screen.getAllByRole('button', { name: 'Close' });
  fireEvent.click(closes[closes.length - 1]);
  expect(screen.getByText('You have unsaved changes. Discard them?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Limit profile name')).toBeTruthy();
});

test('a stale version keeps the draft, reloads the server version and saves against it', async () => {
  session(['limit.view', 'limit.modify']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(
      url.endsWith('/limit-profiles/CUSTOMER_STD')
        ? { ...profile, version: 4, name: 'Changed by someone else' }
        : page([profile]),
    ),
  );
  const stale = Object.assign(new Error('Version conflict'), { status: 409 });
  (ApiClient.patch as jest.Mock)
    .mockRejectedValueOnce(stale)
    .mockResolvedValueOnce({ ...profile, version: 5, name: 'Renamed' });
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByText('View details'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit limit profile' }));
  fireEvent.change(screen.getByLabelText('Limit profile name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));

  expect(await screen.findByText(/changed after you opened it \(now version 4\)/)).toBeTruthy();
  expect((screen.getByLabelText('Limit profile name') as HTMLInputElement).value).toBe('Renamed');
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await waitFor(() =>
    expect(ApiClient.patch).toHaveBeenLastCalledWith(
      '/internal/limit-profiles/CUSTOMER_STD',
      expect.objectContaining({ name: 'Renamed', version: 4 }),
    ),
  );
});

test('a saved edit shows its version and reopens the saved profile from the server', async () => {
  session(['limit.view', 'limit.modify']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(
      url.endsWith('/limit-profiles/CUSTOMER_STD')
        ? { ...profile, version: 4, name: 'Renamed' }
        : page([profile]),
    ),
  );
  (ApiClient.patch as jest.Mock).mockResolvedValue({ ...profile, version: 4, name: 'Renamed' });
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByText('View details'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit limit profile' }));
  fireEvent.change(screen.getByLabelText('Limit profile name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));

  const banner = await screen.findByRole('status', { name: 'Limit profile saved' });
  expect(banner.textContent).toContain('Saved limit profile CUSTOMER_STD (version 4)');
  expect(banner.textContent).toContain('Threshold rules are unchanged by this save.');
  fireEvent.click(screen.getByRole('button', { name: 'Open saved profile' }));
  expect(await screen.findByText('Renamed')).toBeTruthy();
});

test('the rule count comes from the rules registry total and never changes the configuration status shown', async () => {
  session(['limit.view']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(
      url.includes('/limit-profiles/CUSTOMER_STD/rules?')
        ? { data: [], total: 7, page: 1, limit: 1, totalPages: 7 }
        : page([profile]),
    ),
  );
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByText('View details'));
  expect(await screen.findByText(/Threshold rules on this profile: 7/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit limit profile' })).toBeNull();
});

test('a failed rules read is shown as unavailable, never as zero', async () => {
  session(['limit.view']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url.includes('/limit-profiles/CUSTOMER_STD/rules?')
      ? Promise.reject(new Error('Rules registry offline'))
      : Promise.resolve(url.startsWith('/internal/limit-profiles?') ? page([profile]) : page([])),
  );
  render(<CommercialRulesScreen initialTab="limits" />);
  fireEvent.click(await screen.findByText('View details'));
  const alert = await screen.findByText(/Threshold rules unavailable/);
  expect(alert.textContent).toContain('Threshold rules unavailable: Rules registry offline');
  expect(alert.textContent).toContain('not shown as zero');
});
