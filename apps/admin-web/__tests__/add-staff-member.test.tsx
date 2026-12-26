import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { AddStaffMember } from '../src/components/AddStaffMember';
import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

const post = jest.spyOn(ApiClient, 'post');
beforeEach(() => post.mockReset());

const add = (email: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add a staff member' }));
  fireEvent.change(screen.getByLabelText('Their email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
};

test('a new login shows its temporary password once and leads to giving a role', async () => {
  post.mockResolvedValue({
    principalId: 'p1',
    email: 'ada@monienaija.com',
    temporaryPassword: 'temp-pass-12',
  });
  const onAdded = jest.fn();
  const onGiveRole = jest.fn();
  render(<AddStaffMember onAdded={onAdded} onGiveRole={onGiveRole} />);
  add('ada@monienaija.com');
  expect((await screen.findByLabelText('Temporary password')).textContent).toBe('temp-pass-12');
  expect(post).toHaveBeenCalledWith('/internal/a2/workforce/staff-logins', {
    email: 'ada@monienaija.com',
  });
  expect(onAdded).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Give them a role' }));
  expect(onGiveRole).toHaveBeenCalledWith('p1');
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText('temp-pass-12')).toBeNull();
});

test('a wrong email is not sent, and an email in use is explained', async () => {
  post.mockRejectedValue(Object.assign(new Error('x'), { status: 409 }));
  render(<AddStaffMember onAdded={jest.fn()} />);
  add('ada');
  expect(screen.getByRole('alert').textContent).toMatch(/full email address/);
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Their email'), { target: { value: 'a@b.co' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/already has a login/));
});

test('a temporary password has to be replaced at sign-in', async () => {
  post.mockRejectedValueOnce(Object.assign(new Error('choose'), { status: 428 }));
  post.mockRejectedValueOnce(Object.assign(new Error('You have no role now'), { status: 403 }));
  useAuthStore.setState({ isLoading: false, error: null, sessionEnded: false });
  render(<LoginScreen />);
  fireEvent.change(screen.getByLabelText('Email or username'), { target: { value: 'a@b.co' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'temp-pass-12' } });
  fireEvent.click(screen.getByRole('button', { name: /Sign In/ }));
  const chosen = await screen.findByLabelText('New password');
  fireEvent.change(chosen, { target: { value: 'my-own-pass' } });
  const repeat = screen.getByLabelText('New password again');
  fireEvent.change(repeat, { target: { value: 'different' } });
  fireEvent.click(screen.getByRole('button', { name: /Save and sign in/ }));
  expect(screen.getByText('The two new passwords are not the same')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.change(repeat, { target: { value: 'my-own-pass' } });
  fireEvent.click(screen.getByRole('button', { name: /Save and sign in/ }));
  await screen.findByText('You have no role now');
  expect(post).toHaveBeenLastCalledWith('/internal/a2/workforce/local-admin-sessions', {
    email: 'a@b.co',
    password: 'temp-pass-12',
    newPassword: 'my-own-pass',
  });
  expect(screen.queryByLabelText('New password')).toBeNull();
});
