/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';

import { CustomerRecordSearchScreen } from '../src/screens/authenticated/CustomerRecordSearchScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

function setPrincipal(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: ['CUSTOMER_SERVICE'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: false,
    } as never,
  });
}

const match = {
  id: 'cust-1',
  reference: 'mn-cus-0123456789abcdef01234567',
  displayName: 'Adaeze N. Okonkwo',
  legalName: 'Adaeze Ngozi Okonkwo',
  status: 'ACTIVE',
  type: 'INDIVIDUAL',
};

beforeEach(() => jest.clearAllMocks());

test('U03 searches the scoped customer endpoint and states the search-integration limit', async () => {
  setPrincipal(['customer.view']);
  (ApiClient.get as jest.Mock).mockResolvedValue({ data: [match], page: 1, limit: 5, total: 1 });
  const open = jest.fn();
  const view = render(<CustomerRecordSearchScreen onOpenCustomer={open} />);
  expect(view.getByRole('heading', { name: 'Find a record or workspace' })).toBeTruthy();
  fireEvent.change(view.getByLabelText(/Name, business reference/), {
    target: { value: 'Adaeze' },
  });
  await waitFor(() =>
    expect(ApiClient.get).toHaveBeenCalledWith('/internal/customers?page=1&limit=5&search=Adaeze'),
  );
  expect(await view.findByText('Adaeze N. Okonkwo')).toBeTruthy();
  expect(view.getByText(/Customer · Active · INDIVIDUAL/)).toBeTruthy();
  expect(view.getByRole('note', { name: 'Search integration required' }).textContent).toMatch(
    /Use the existing scoped directory when a source cannot support search/,
  );
  fireEvent.click(view.getByRole('button', { name: 'Open Customer 360' }));
  expect(open).toHaveBeenCalledWith('cust-1');
});

test('U03 never fabricates results: an error offers the directory fallback instead', async () => {
  setPrincipal(['customer.view']);
  (ApiClient.get as jest.Mock).mockRejectedValue(new Error('unavailable'));
  const view = render(<CustomerRecordSearchScreen />);
  fireEvent.change(view.getByLabelText(/Name, business reference/), { target: { value: 'Ad' } });
  expect(
    await view.findByText(/use the customer directory, which is\s+the scoped fallback/),
  ).toBeTruthy();
});

test('U03 denies itself without the customer.view function', () => {
  setPrincipal([]);
  const view = render(<CustomerRecordSearchScreen />);
  expect(view.getByRole('alert').textContent).toMatch(/not available to this workforce role/);
  expect(ApiClient.get).not.toHaveBeenCalled();
});

test('U03 failed search offers a working retry and never claims no match', async () => {
  setPrincipal(['customer.view']);
  (ApiClient.get as jest.Mock)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ data: [match], page: 1, limit: 5, total: 1 });
  const view = render(<CustomerRecordSearchScreen />);
  fireEvent.change(view.getByLabelText(/Name, business reference/), { target: { value: 'Ad' } });
  fireEvent.click(await view.findByRole('button', { name: 'Retry search' }));
  expect(await view.findByText('Adaeze N. Okonkwo')).toBeTruthy();
  expect(view.queryByText(/No permitted record matches/)).toBeNull();
});

test('U03 successful empty search names the applied search term', async () => {
  setPrincipal(['customer.view']);
  (ApiClient.get as jest.Mock).mockResolvedValue({ data: [], page: 1, limit: 5, total: 0 });
  const view = render(<CustomerRecordSearchScreen />);
  fireEvent.change(view.getByLabelText(/Name, business reference/), {
    target: { value: 'Zzz' },
  });
  expect(await view.findByText('No permitted record matches “Zzz”.')).toBeTruthy();
  expect(view.getByText('Search: Zzz')).toBeTruthy();
});
