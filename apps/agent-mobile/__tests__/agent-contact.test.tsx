import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AgentContactCard } from '../src/screens/authenticated/AgentContactCard';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
const unverified = { registeredPhone: null, verifiedAt: null, smsEnabled: false };
const verified = {
  registeredPhone: '8012345678',
  verifiedAt: '2026-01-01T00:00:00Z',
  smsEnabled: false,
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  (ApiClient.get as jest.Mock).mockResolvedValue(unverified);
  (ApiClient.post as jest.Mock).mockImplementation(async (path: string) => {
    if (path.endsWith('/otp/verify')) return { verificationToken: 'temporary-proof' };
    if (path.endsWith('/contact/phone')) return verified;
    return { status: 'OTP_REQUEST_ACCEPTED' };
  });
  (ApiClient.patch as jest.Mock).mockResolvedValue({ ...verified, smsEnabled: true });
});

afterEach(() => {
  act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
});

test('verifies registered phone via existing OTP and explicitly opts in to SMS', async () => {
  const screen = render(<AgentContactCard />);
  await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
  fireEvent.changeText(screen.getByTestId('agent-contact-phone'), '08012345678');
  fireEvent.press(screen.getByText('Send me a code'));
  await waitFor(() => expect(screen.getByTestId('agent-contact-code')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('agent-contact-code'), '123456');
  fireEvent.press(screen.getByText('Confirm phone'));
  await waitFor(() => expect(screen.getByText('Verified: 8012345678')).toBeTruthy());
  expect(ApiClient.post).toHaveBeenCalledWith('api/v1/agents/me/contact/phone', {
    phone: '08012345678',
    verificationToken: 'temporary-proof',
  });
  expect(screen.queryByTestId('agent-contact-code')).toBeNull();
  fireEvent.press(screen.getByText('Turn on SMS'));
  await waitFor(() => expect(screen.getByText('SMS messages are on')).toBeTruthy());
  expect(ApiClient.patch).toHaveBeenCalledWith(
    'api/v1/agents/me/contact/notification-preferences',
    { smsEnabled: true },
  );
});

test('editing phone invalidates pending OTP and failed proof does not save a contact', async () => {
  const screen = render(<AgentContactCard />);
  await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
  fireEvent.changeText(screen.getByTestId('agent-contact-phone'), '08012345678');
  fireEvent.press(screen.getByText('Send me a code'));
  await waitFor(() => expect(screen.getByTestId('agent-contact-code')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('agent-contact-phone'), '08099999999');
  expect(screen.queryByTestId('agent-contact-code')).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText('Send me a code'));
  await waitFor(() => expect(screen.getByTestId('agent-contact-code')).toBeTruthy());
  (ApiClient.post as jest.Mock).mockRejectedValueOnce(new Error('invalid code'));
  fireEvent.changeText(screen.getByTestId('agent-contact-code'), '123456');
  fireEvent.press(screen.getByText('Confirm phone'));
  await waitFor(() =>
    expect(screen.getByTestId('agent-contact-message').props.children).toContain(
      'That did not work',
    ),
  );
  expect(screen.queryByTestId('agent-contact-code')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.some(([path]) => path.endsWith('/contact/phone')),
  ).toBe(false);
});

test('contact read failure never claims an unverified phone and can retry', async () => {
  (ApiClient.get as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  const screen = render(<AgentContactCard />);
  await waitFor(() => expect(screen.getByText('We could not load your phone.')).toBeTruthy());
  expect(screen.queryByText('No phone confirmed yet.')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('No phone confirmed yet.')).toBeTruthy());
  expect(ApiClient.get).toHaveBeenCalledTimes(2);
  expect(ApiClient.post).not.toHaveBeenCalled();
});
