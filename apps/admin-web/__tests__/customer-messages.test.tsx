import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { CustomerMessagesScreen } from '../src/screens/authenticated/CustomerMessagesScreen';
import { canAccessAdminView } from '../src/screens/authenticated/navigation-access';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
const WRITE = 'notification.message_customers';
const APPROVE = 'notification.approve_messages';
const message = (change: object = {}) => ({
  id: 'm-1',
  kind: 'MESSAGE',
  title: 'New hours',
  body: 'We answer until 9pm.',
  audienceName: 'Everyone',
  example: null,
  people: 27,
  sendAt: null,
  endsAt: null,
  sentAt: null,
  status: 'WAITING',
  createdBy: 'writer',
  createdAt: '2026-12-26T02:00:00.000Z',
  decidedBy: null,
  refusedBecause: null,
  ...change,
});
let waiting: object[] = [];
function signIn(principalId: string, scopes: string[], readOnlyPrincipal = false) {
  const principal = {
    type: 'OPERATOR',
    principalId,
    sessionId: 's',
    audience: 'workforce-admin',
    roles: [],
    scopes,
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
    readOnlyPrincipal,
  } as never;
  useAuthStore.setState({ principal });
  return principal;
}
beforeEach(() => {
  jest.resetAllMocks();
  waiting = [];
  (ApiClient.post as jest.Mock).mockResolvedValue({ status: 'SENT' });
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/choices')
        ? {
            everyone: 27,
            levels: [{ value: 'LEVEL_1', name: 'Level 1', people: 24 }],
            classes: [{ value: 'BASIC', name: 'Basic', people: 0 }],
          }
        : path.endsWith('/templates')
          ? {
              items: [
                { id: 't-1', name: 'Holiday', title: 'Happy holidays', body: 'We are open.' },
              ],
            }
          : path.endsWith('/wordings')
            ? {
                items: [
                  {
                    eventKey: 'money.funded',
                    name: 'Money added to the wallet',
                    title: 'Wallet funded',
                    body: '{amount} was added to your wallet.',
                    blanks: ['amount'],
                    standard: {
                      title: 'Wallet funded',
                      body: '{amount} was added to your wallet.',
                    },
                    waiting: false,
                    example: '₦2,500.00 was added to your wallet.',
                  },
                ],
              }
            : { items: path.includes('WAITING') ? waiting : [], hasMore: false },
    ),
  );
});

test('a message is checked first, and one to everyone goes for approval', async () => {
  signIn('writer', [WRITE]);
  render(<CustomerMessagesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check it' }));
  expect(screen.getByRole('alert').textContent).toBe('Write a title.');
  fireEvent.change(screen.getByLabelText('Start from a saved wording (optional)'), {
    target: { value: 't-1' },
  });
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Happy holidays');
  expect(
    within(screen.getByLabelText('How customers see it')).getByText('We are open.'),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check it' }));
  expect(screen.getByText(/Send to everyone: 27 customers\?/)).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  expect(
    await screen.findByText(/Another person must approve it before customers see it/),
  ).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/customer-messages', {
    title: 'Happy holidays',
    body: 'We are open.',
    audience: 'ALL',
  });
});

test('an empty group is refused before anything is sent; the time is read as Lagos time', async () => {
  signIn('writer', [WRITE]);
  render(<CustomerMessagesScreen />);
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Hello' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello there' } });
  fireEvent.change(screen.getByLabelText('Who gets it'), { target: { value: 'CUSTOMER_CLASS' } });
  fireEvent.change(screen.getByLabelText('Class of service'), { target: { value: 'BASIC' } });
  fireEvent.click(screen.getByRole('button', { name: 'Check it' }));
  expect(screen.getByRole('alert').textContent).toBe('No customer is in this group today.');
  fireEvent.change(screen.getByLabelText('Who gets it'), { target: { value: 'KYC_LEVEL' } });
  fireEvent.change(screen.getByLabelText('KYC level'), { target: { value: 'LEVEL_1' } });
  fireEvent.change(screen.getByLabelText('Send later (optional)'), {
    target: { value: '2099-01-02T09:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Check it' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/internal/customer-messages',
      expect.objectContaining({
        audience: 'KYC_LEVEL',
        audienceValue: 'LEVEL_1',
        sendAt: '2099-01-02T08:00:00.000Z',
      }),
    ),
  );
});

test('the writer cannot approve their own message; another person can approve or refuse', async () => {
  waiting = [message()];
  signIn('writer', [WRITE, APPROVE]);
  const own = render(<CustomerMessagesScreen />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Waiting (1)' }));
  expect(screen.getByText(/You wrote this one, so another person must approve it/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  own.unmount();

  signIn('checker', [APPROVE]);
  render(<CustomerMessagesScreen />);
  expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Write a message' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refuse' }));
  fireEvent.change(screen.getByLabelText('Why you refuse'), { target: { value: 'Wrong time' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refuse' }));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/internal/customer-messages/m-1/refuse', {
      reason: 'Wrong time',
    }),
  );
});

test('the wording of an automatic message is changed through approval', async () => {
  signIn('writer', [WRITE]);
  render(<CustomerMessagesScreen />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Automatic messages' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Change the wording: Money added to the wallet' }),
  );
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Good news! {amount} is in your wallet.' },
  });
  expect(screen.getByText('Good news! ₦2,500.00 is in your wallet.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  expect(
    await screen.findByText(/The old wording stays until another person approves/),
  ).toBeTruthy();
});

test('the page is in the menu for either function only, and a look-only login cannot write', async () => {
  expect(canAccessAdminView('customerMessages', [WRITE], [])).toBe(true);
  expect(canAccessAdminView('customerMessages', [APPROVE], [])).toBe(true);
  expect(
    canAccessAdminView('customerMessages', ['notification.view_deliveries'], []),
  ).toBe(false);
  signIn('a', [WRITE], true);
  render(<CustomerMessagesScreen />);
  await screen.findByText('Nothing is waiting for approval.');
  expect(screen.queryByRole('tab', { name: 'Write a message' })).toBeNull();
});
