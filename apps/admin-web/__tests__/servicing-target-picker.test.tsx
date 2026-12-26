import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { ServicingTargetPicker, contextualTarget } from '../src/components/ServicingTargetPicker';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn() } }));
const customer = { id: '11111111-1111-4111-8111-111111111111', reference: 'cust-fresh' };
const matches = (items: unknown[]) => ({ items, hasMore: false });
beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

it('never selects raw text or late results; returns the UUID from the selected scoped match', async () => {
  const onChange = jest.fn();
  let reply!: (v: unknown) => void;
  (ApiClient.get as jest.Mock)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    )
    .mockResolvedValueOnce(matches([customer]));
  render(
    <ServicingTargetPicker workflow="fraud" value={null} disabled={false} onChange={onChange} />,
  );
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'c' } });
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
  expect(ApiClient.get).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'old' } });
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  fireEvent.change(input, { target: { value: 'fresh' } });
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  await act(async () => {
    reply(matches([{ ...customer, reference: 'cust-obsolete' }]));
  });
  expect(ApiClient.get).toHaveBeenLastCalledWith(
    '/internal/compliance-cases/customer-options?scope=FRAUD&search=fresh',
    expect.objectContaining({ signal: expect.anything() }),
  );
  expect(screen.queryByText(/cust-obsolete/)).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /cust-fresh/ }));
  expect(onChange).toHaveBeenCalledWith(customer);
});

it('preserves a contextual UUID and distinguishes unavailable results from a valid empty search', async () => {
  const onChange = jest.fn();
  const props = { workflow: 'support' as const, disabled: false, onChange };
  const { rerender } = render(
    <ServicingTargetPicker {...props} value={contextualTarget(customer.id)} />,
  );
  expect(screen.getByText('the one you were viewing')).toBeTruthy();
  expect(screen.queryByText(customer.id)).toBeNull();
  expect(ApiClient.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Change agent'));
  expect(onChange).toHaveBeenCalledWith(null);
  rerender(<ServicingTargetPicker {...props} value={null} />);
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce(matches([{ id: 'invalid', reference: 'wrong' }]))
    .mockResolvedValueOnce(matches([]));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'invalid' } });
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  expect(screen.getByRole('alert').textContent).toContain('The agent search did not work');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  expect(screen.getByRole('status').textContent).toContain('No agent found');
});
