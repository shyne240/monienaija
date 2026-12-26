import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { approvalWords } from '../src/components/approval-words';
import { ChangeStaffLogin } from '../src/components/ChangeStaffLogin';
import { MyLoginScreen } from '../src/screens/authenticated/MyLoginScreen';
import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

const post = jest.spyOn(ApiClient, 'post');
const get = jest.spyOn(ApiClient, 'get');
const patch = jest.spyOn(ApiClient, 'patch');
beforeEach(() => [post, get, patch].forEach((mock) => mock.mockReset()));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('after the password, sign-in asks for the code that was sent', async () => {
  post.mockRejectedValueOnce(
    new ApiError('code', 428, undefined, undefined, undefined, undefined, {
      codeId: 'c1',
      sentTo: ['ad•••@monienaija.com'],
      minutes: 10,
    }),
  );
  post.mockRejectedValueOnce(new ApiError('That code is not right. Check it and try again.', 400));
  useAuthStore.setState({ isLoading: false, error: null, sessionEnded: false });
  render(<LoginScreen />);
  type('Email or username', 'ada@monienaija.com');
  type('Password', 'my-own-pass');
  fireEvent.click(screen.getByRole('button', { name: /Sign In/ }));
  await screen.findByText(/We sent a code to ad•••@monienaija.com/);
  type('Sign-in code', '123456');
  fireEvent.click(screen.getByRole('button', { name: /Finish signing in/ }));
  await screen.findByText('That code is not right. Check it and try again.');
  expect(post.mock.calls[1]![1]).toEqual({
    email: 'ada@monienaija.com',
    password: 'my-own-pass',
    codeId: 'c1',
    code: '123456',
  });
});

test('my login: a test address is pointed out and only what changed is sent', async () => {
  get.mockResolvedValue({
    login: { email: 'operations@monienaija.local', phone: null, codeBy: 'EMAIL' },
  });
  patch.mockResolvedValue({ email: 'ada@monienaija.com', phone: null });
  render(<MyLoginScreen />);
  await screen.findByText(/is not a real address/);
  type('Email', 'ada@monienaija.com');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Type your password now.')).toBeTruthy();
  expect(patch).not.toHaveBeenCalled();
  type('Your password now', 'my-own-pass');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/internal/a2/workforce/staff-logins/me', {
      password: 'my-own-pass',
      email: 'ada@monienaija.com',
    }),
  );
});

test('the owner can change the email a staff member signs in with', async () => {
  patch.mockResolvedValue({});
  const onChanged = jest.fn();
  render(<ChangeStaffLogin principalId="p1" email="ada@monienaija.local" onChanged={onChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change their email or phone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert').textContent).toBe('Type the new email or phone.');
  type('New email', 'ada@monienaija.com');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/They now sign in with ada@monienaija.com/);
  expect(patch).toHaveBeenCalledWith('/internal/a2/workforce/staff-logins', {
    principalId: 'p1',
    email: 'ada@monienaija.com',
  });
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test('the person approving sees how the sign-in code will be sent', () => {
  const item = {
    actionType: 'SECURITY_SETTINGS_CHANGE',
    policy: { requestDetails: { staffCodeBy: 'BOTH' } },
  } as unknown as Parameters<typeof approvalWords>[0];
  const { facts } = approvalWords(item, (code) => code);
  expect(facts).toContainEqual(['Staff sign-in code goes by', 'Email and SMS']);
});
