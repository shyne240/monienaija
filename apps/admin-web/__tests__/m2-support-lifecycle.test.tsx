import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SupportTicketsScreen } from '../src/screens/authenticated/SupportTicketsScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const ticket = (id: string) => ({
  id,
  reference: `T-${id}`,
  status: 'OPEN',
  assignedTo: null,
  version: 1,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
});
const message = (id: string) => ({
  id: `m-${id}`,
  ticketId: id,
  authorType: 'OPERATOR',
  authorId: 'operator',
  body: `private-${id}`,
  isInternal: true,
  createdAt: '2026-11-01T00:00:00Z',
});
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function session(id: string) {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: id,
      audience: 'workforce-admin',
      roles: ['SUPPORT'],
      scopes: ['customer.manage_support_case'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
    sessionId: id,
    token: id,
    isAuthenticated: true,
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  session('one');
});
function views() {
  return screen.getAllByRole('button', { name: 'View' });
}
// S03/S06: Send/Resolve/Close first open a local review; only the confirm control posts.
function confirmSend() {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
}
function confirmResolution() {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm resolution' }));
}

test('out-of-order detail and messages never cross ticket selection; draft clears', async () => {
  const detailA = deferred<any>();
  const messagesA = deferred<any>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('?'))
      return Promise.resolve({ items: [ticket('A'), ticket('B')], pagination: { total: 2 } });
    if (path.endsWith('/A/messages')) return messagesA.promise;
    if (path.endsWith('/B/messages')) return Promise.resolve([message('B')]);
    if (path.endsWith('/A')) return detailA.promise;
    return Promise.resolve(ticket('B'));
  });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  fireEvent.click(views()[1]);
  await screen.findByText('private-B');
  await act(async () => {
    detailA.resolve(ticket('A'));
    await detailA.promise;
  });
  expect(screen.getByText('private-B')).toBeTruthy();
  expect(screen.queryByText('Ticket T-A')).toBeNull();
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'draft for B' } });
  fireEvent.click(views()[0]);
  expect(screen.getByRole('group', { name: 'Discard ticket changes' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
  await act(async () => {
    await Promise.resolve();
  });
  expect((screen.getByLabelText('Message') as HTMLInputElement).value).toBe('');
  fireEvent.click(views()[1]);
  await screen.findByText('private-B');
  await act(async () => {
    messagesA.resolve([message('A')]);
    await messagesA.promise;
  });
  expect(screen.queryByText('private-A')).toBeNull();
});

test('session change clears selected data and ignores late message reads', async () => {
  const late = deferred<any>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? late.promise
        : Promise.resolve(ticket('A')),
  );
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByLabelText('Message');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'secret draft' } });
  act(() => session('two'));
  await act(async () => {
    late.resolve([message('A')]);
    await late.promise;
  });
  expect(screen.queryByText('private-A')).toBeNull();
  expect(screen.queryByDisplayValue('secret draft')).toBeNull();
});

test('mismatched message receipt is uncertain, single-flight and requires reload', async () => {
  const pending = deferred<any>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockReturnValue(pending.promise);
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByLabelText('Message');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Customer reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  // Pre-send review: nothing posted (and no attempt/key created) before confirmation.
  expect(screen.getByTestId('support-message-review')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
  confirmSend();
  expect(screen.queryByRole('button', { name: 'Confirm send' })).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  expect((views()[0] as HTMLButtonElement).disabled).toBe(true);
  await act(async () => {
    pending.resolve({ ...message('other'), body: 'Customer reply', isInternal: false });
    await pending.promise;
  });
  expect(await screen.findByText(/Message receipt did not match/)).toBeTruthy();
  // The locked attempt is surfaced as an uncertain write quoting its request reference.
  expect(screen.getByTestId('support-message-uncertain')).toBeTruthy();
  expect(screen.getByText(/We could not confirm whether this was applied/)).toBeTruthy();
  expect(
    screen.getByText((ApiClient.post as jest.Mock).mock.calls[0][2].idempotencyKey),
  ).toBeTruthy();
  expect(screen.queryByText('Customer-visible message added.')).toBeNull();
  expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  await waitFor(() => expect(screen.queryByText(/Message receipt did not match/)).toBeNull());
});

test('invalid detail or cross-ticket messages are rejected rather than showing stale records', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([message('B')])
        : Promise.resolve(ticket('B')),
  );
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('Ticket detail returned an invalid response.');
  expect(screen.queryByLabelText('Message')).toBeNull();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([message('B')])
        : Promise.resolve(ticket('A')),
  );
  fireEvent.click(views()[0]);
  await screen.findByText('Ticket messages returned an invalid response.');
  expect(screen.queryByText('private-B')).toBeNull();
});

test('status updates require a matching newer version before confirmation', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock)
    .mockResolvedValueOnce({ ...ticket('A'), status: 'CLOSED', version: 2 })
    .mockResolvedValueOnce({ ...ticket('A'), status: 'RESOLVED', version: 2 });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByLabelText('Message');
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  expect(screen.getByTestId('support-status-review')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
  confirmResolution();
  await screen.findByText(/Status receipt did not match/);
  expect(screen.queryByText('Status → RESOLVED')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'I reviewed the ticket and audit history' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  confirmResolution();
  expect(await screen.findByText('Status → RESOLVED')).toBeTruthy();
  expect(screen.getByTestId('support-result-receipt')).toBeTruthy();
  expect(ApiClient.post).toHaveBeenLastCalledWith('/internal/support/tickets/A/status', {
    status: 'RESOLVED',
    version: 1,
  });
});

test('late mutation receipt after a session change cannot confirm or refresh old ticket', async () => {
  const pending = deferred<any>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockReturnValue(pending.promise);
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByLabelText('Message');
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  confirmResolution();
  act(() => session('two'));
  await act(async () => {
    pending.resolve({ ...ticket('A'), status: 'RESOLVED', version: 2 });
    await pending.promise;
  });
  expect(screen.queryByText('Status → RESOLVED')).toBeNull();
  expect(screen.queryByLabelText('Message')).toBeNull();
});

test('unconfirmed message retains a single idempotency key across reload and retry', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock)
    .mockRejectedValueOnce(new Error('Network lost'))
    .mockResolvedValueOnce({ ...message('A'), body: 'Customer reply', isInternal: false });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Customer reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  confirmSend();
  await screen.findByText(/Network lost/);
  const first = (ApiClient.post as jest.Mock).mock.calls[0][2].idempotencyKey;
  expect(first).toMatch(/^[0-9a-f]{48}$/);
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'I reviewed the ticket and audit history' }),
  );
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect((screen.getByLabelText('Message') as HTMLInputElement).value).toBe('Customer reply');
  expect((screen.getByLabelText('Message') as HTMLInputElement).disabled).toBe(true);
  // Retrying the locked attempt posts directly with the same key — no second review.
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Customer-visible message added.')).toBeTruthy();
  expect(screen.getByTestId('support-result-receipt')).toBeTruthy();
  expect((ApiClient.post as jest.Mock).mock.calls[1][2].idempotencyKey).toBe(first);
});

test('failed history reload does not unlock an uncertain message retry', async () => {
  let historyReads = 0;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? ++historyReads === 1
          ? Promise.resolve([])
          : Promise.reject(new Error('History unavailable'))
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('Network lost'));
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Customer reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  confirmSend();
  await screen.findByText(/Network lost/);
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  await screen.findByText('History unavailable');
  expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Reload ticket and inspect' })).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('read-only session cannot perform ticket mutations even with a support scope', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
    })),
  );
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  expect((screen.getByRole('button', { name: 'Resolve' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByLabelText('Message') as HTMLInputElement).disabled).toBe(true);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('expired message retry key is not reused after its retention window', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000000);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('Network lost'));
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  confirmSend();
  await screen.findByText(/Network lost/);
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'I reviewed the ticket and audit history' }),
  );
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  clock.mockReturnValue(1000000 + 24 * 60 * 60 * 1000);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(screen.getByText(/previous message attempt cannot be safely retried/)).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});

test('dirty ticket close retains the draft and restores focus when kept', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  views()[0].focus();
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Ticket T-A' }));
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Draft reply' } });
  const close = screen.getAllByRole('button', { name: 'Close' })[0];
  close.focus();
  fireEvent.click(close);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(document.activeElement).toBe(close);
  expect((screen.getByLabelText('Message') as HTMLInputElement).value).toBe('Draft reply');
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('unconfirmed status stays locked after fresh detail and history until independent review', async () => {
  const report = jest.fn();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('network lost'));
  render(<SupportTicketsScreen onSupportGuardChange={report} />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  confirmResolution();
  await screen.findByText(/network lost/);
  expect(report).toHaveBeenLastCalledWith(true, false);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reload ticket and inspect' }));
  await screen.findByRole('button', { name: 'I reviewed the ticket and audit history' });
  expect((screen.getByRole('button', { name: 'Resolve' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(
    screen.getByText(/fresh read or missing message cannot exclude a late commit/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'I reviewed the ticket and audit history' }));
  expect((screen.getByRole('button', { name: 'Resolve' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('closing an uncertain status requires explicit discard of the local lock', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('network lost'));
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  confirmResolution();
  await screen.findByText(/network lost/);
  fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
  expect(screen.getByRole('group', { name: 'Discard ticket changes' })).toBeTruthy();
  expect(screen.getByText(/unconfirmed action may already have occurred/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByRole('button', { name: 'Reload ticket and inspect' })).toBeTruthy();
});

test('shell navigation protects support message drafts', async () => {
  const { Layout } = await import('../src/screens/authenticated/Layout');
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('/internal/support/tickets?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : path.endsWith('/tickets/A')
          ? Promise.resolve(ticket('A'))
          : Promise.resolve([]),
  );
  const view = render(<Layout />);
  fireEvent.click(view.getByTestId('nav-support'));
  await view.findByText('T-A');
  fireEvent.click(view.getAllByRole('button', { name: 'View' })[0]);
  await view.findByText('No messages on this ticket.');
  fireEvent.change(view.getByLabelText('Message'), { target: { value: 'Draft message' } });
  fireEvent.click(view.getByTestId('nav-dashboard'));
  expect(view.getByRole('dialog', { name: 'Leave support ticket review?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect(view.getByLabelText('Message')).toHaveProperty('value', 'Draft message');
  fireEvent.click(view.getByTestId('nav-dashboard'));
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(view.queryByLabelText('Message')).toBeNull();
});

test('ticket drawer traps focus and Escape respects unsaved-message protection', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  const trigger = views()[0];
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: 'Support ticket detail' });
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'unsent draft' } });
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('group', { name: 'Discard ticket changes' })).toBeTruthy();
  expect(screen.getByDisplayValue('unsent draft')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
  expect(screen.queryByRole('dialog', { name: 'Support ticket detail' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('the primary queue status control uses the existing server-side filter', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [ticket('A')],
    pagination: { total: 1 },
  });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.change(screen.getByLabelText('Filter support queue by status'), {
    target: { value: 'OPEN' },
  });
  await waitFor(() =>
    expect(
      (ApiClient.get as jest.Mock).mock.calls.some(([url]) => url.includes('status=OPEN')),
    ).toBe(true),
  );
  expect(screen.getByLabelText('Filter support queue by status')).toHaveProperty('value', 'OPEN');
});

test('S01: the queue leads with subject, customer context, priority, and assignment', async () => {
  const complaint = {
    ...ticket('A'),
    subject: 'Transfer marked complete, recipient not credited',
    customerId: 'customer-12345678',
    priority: 'HIGH',
    assignedTo: 'operator-1',
    assignedToName: 'Ada Support',
  };
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [complaint],
    pagination: { total: 1 },
  });
  render(<SupportTicketsScreen />);

  const row = await screen.findByText(complaint.subject).then((node) => node.closest('tr'));
  expect(row).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Subject / reference' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Customer / Agent' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Priority' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Status' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Assigned' })).toBeTruthy();
  expect(row?.textContent).toContain('T-A');
  expect(row?.textContent).toContain('Customer customer');
  expect(row?.textContent).toContain('HIGH');
  expect(row?.textContent).toContain('Ada Support');
  expect(screen.getByText('My permitted scope · enforced by the server')).toBeTruthy();

  const advancedFilters = screen.getByText('More queue filters').closest('details');
  expect(advancedFilters?.open).toBe(false);
  fireEvent.click(screen.getByText('More queue filters'));
  expect(screen.getByLabelText('Filter by priority')).toBeTruthy();
});

/*
 * Approved frame S02 — the internal note is "never sent as a reply", and the pack requires the two
 * modes to be visually distinct rather than distinguished only by a checkbox. These two assertions
 * pin both halves: that the operator is told which mode they are in while composing, and that the
 * request actually carries isInternal, so a note styled as private can never be posted as a reply.
 */
test('S02: the composer states which mode it is in, and the request carries isInternal', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(ticket('A')),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({ ...message('A'), isInternal: true });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByLabelText('Message');

  // Default is a customer-visible reply, and the composer says so.
  expect(screen.getByText('Customer-visible reply')).toBeTruthy();
  expect(screen.getByText(/The customer will be able to read this/)).toBeTruthy();

  // Switching to an internal note changes the statement to the "never sent" rule.
  fireEvent.click(screen.getByLabelText('Internal operator note'));
  // "Internal note" is also the checkbox's own label, so assert on the disclosure's text, which
  // only the note carries. Finding the words "never sent to the customer" is the substantive check:
  // that is the frame's rule, stated where the operator is writing.
  expect(screen.getByText(/never sent to the customer, and not a reply/)).toBeTruthy();
  expect(screen.queryByText(/The customer will be able to read this/)).toBeNull();

  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Investigating outcome' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(screen.getByText(/Internal note on ticket T-A/)).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
  confirmSend();
  await waitFor(() => expect(ApiClient.post).toHaveBeenCalled());
  const [, body] = (ApiClient.post as jest.Mock).mock.calls[0];
  expect(body.isInternal).toBe(true);
});

test('S03/S04: agent ticket review and receipt use agent copy, never customer copy', async () => {
  const agentTicket = { ...ticket('A'), agentId: 'agent-123', customerId: null };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [agentTicket], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(agentTicket),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...message('A'),
    body: 'Agent reply',
    isInternal: false,
  });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');
  expect(screen.getByText('Agent-visible reply')).toBeTruthy();
  expect(screen.getByText(/The agent will be able to read this/)).toBeTruthy();
  expect(screen.queryByText(/Customer-visible/)).toBeNull();

  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Agent reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const review = screen.getByTestId('support-message-review');
  expect(review.textContent).toContain('Agent-visible message to Agent');
  expect(review.textContent).toContain('agent-123');
  expect(review.textContent).toContain('Agent reply');
  expect(review.textContent).toContain('Nothing has been sent yet.');
  expect(ApiClient.post).not.toHaveBeenCalled();

  // Back to editing preserves the draft and still posts nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Back to editing' }));
  expect((screen.getByLabelText('Message') as HTMLInputElement).value).toBe('Agent reply');
  expect(ApiClient.post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  confirmSend();
  expect(await screen.findByText('Agent-visible message added.')).toBeTruthy();
  expect(screen.getByTestId('support-result-receipt').textContent).toContain('m-A');
  expect(screen.queryByText(/Customer-visible/)).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  expect((ApiClient.post as jest.Mock).mock.calls[0][0]).toBe(
    '/internal/support/tickets/A/messages',
  );
  expect((ApiClient.post as jest.Mock).mock.calls[0][1]).toEqual({
    body: 'Agent reply',
    isInternal: false,
  });
});

test('S06/S07: resolution review can be cancelled, confirm posts no reason and shows a receipt', async () => {
  const customerTicket = { ...ticket('A'), customerId: 'customer-123', agentId: null };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('?')
      ? Promise.resolve({ items: [customerTicket], pagination: { total: 1 } })
      : path.endsWith('/messages')
        ? Promise.resolve([])
        : Promise.resolve(customerTicket),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...customerTicket,
    status: 'RESOLVED',
    version: 2,
  });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  await screen.findByText('No messages on this ticket.');

  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  const review = screen.getByTestId('support-status-review');
  expect(review.textContent).toContain('OPEN → RESOLVED');
  expect(review.textContent).toContain('customer-123');
  expect(review.textContent).toContain('no resolution reason is recorded');
  expect(ApiClient.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel resolution' }));
  expect(screen.queryByTestId('support-status-review')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  confirmResolution();
  expect(await screen.findByText('Status → RESOLVED')).toBeTruthy();
  const receipt = screen.getByTestId('support-result-receipt');
  expect(receipt.textContent).toContain('Previous status');
  expect(receipt.textContent).toContain('OPEN');
  expect(receipt.textContent).toContain('New status');
  expect(receipt.textContent).toContain('RESOLVED');
  // Existing endpoint/payload only — no invented reason field.
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/support/tickets/A/status', {
    status: 'RESOLVED',
    version: 1,
  });

  // Closure from RESOLVED is likewise reviewed first and can be cancelled without posting.
  fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1]);
  expect(screen.getByRole('button', { name: 'Confirm close' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel closure' }));
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('S01: without the support function the inbox is a denied state with no tickets', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: 'one',
      audience: 'workforce-admin',
      roles: ['OPERATIONS'],
      scopes: [],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
    sessionId: 'one',
    isAuthenticated: true,
  } as never);
  render(<SupportTicketsScreen />);
  expect(screen.getByText('Support inbox is not available')).toBeTruthy();
  expect(screen.getByText(/customer\.manage_support_case/)).toBeTruthy();
  expect(screen.queryByText('Support inbox')).toBeNull();
  expect(ApiClient.get).not.toHaveBeenCalled();
});

test('S02: a failed message-history read is an error, never an empty history', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('?'))
      return Promise.resolve({ items: [ticket('A')], pagination: { total: 1 } });
    if (path.endsWith('/messages')) return Promise.reject(new Error('history unavailable'));
    return Promise.resolve(ticket('A'));
  });
  render(<SupportTicketsScreen />);
  await screen.findByText('T-A');
  fireEvent.click(views()[0]);
  expect(await screen.findByText('Message history could not be loaded')).toBeTruthy();
  expect(screen.queryByText('No messages on this ticket.')).toBeNull();
});
