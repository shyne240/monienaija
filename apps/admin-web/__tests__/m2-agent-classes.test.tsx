import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AgentClassesScreen } from '../src/screens/authenticated/AgentClassesScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/components/RecordPicker', () => jest.requireActual('./record-picker-double'));
jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
const cls = (id: string) => ({
  id,
  reference: `REF-${id}`,
  code: `CODE-${id}`,
  name: `Class ${id}`,
  description: null,
  isActive: true,
  requirements: null,
  requiredInformation: null,
  requiredDocumentCategories: null,
  applicableServices: null,
  applicableLimits: null,
  version: 2,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
});
const page = (data: any[], page = 1, total = data.length, limit = 20) => ({
  data,
  page,
  total,
  limit,
  totalPages: Math.ceil(total / limit),
  hasNextPage: page < Math.ceil(total / limit),
});
const limit = (id: string, subjectId = 'a', version: any = 1, isActive = true) => ({
  id,
  subjectType: 'AGENT_CLASS',
  subjectId,
  limitProfileCode: 'SYNTHETIC_PROFILE',
  isActive,
  version,
});
function deferred() {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => (resolve = r));
  return { promise, resolve };
}
/** The class list gives each answer in turn (the last one repeats); no class has limits yet. */
function catalogue(...answers: Array<any[] | Error>) {
  let next = 0;
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url !== '/internal/agents/classes') return Promise.resolve(page([]));
    const answer = answers[Math.min(next++, answers.length - 1)]!;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
}
/** Opening a class reads its limits; the page waits for that before it takes a change. */
const limitsRead = () => waitFor(() => expect(screen.queryByText('Loading limits…')).toBeNull());
beforeEach(() => {
  jest.resetAllMocks();
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: ['AGENT_NETWORK_MANAGER'],
      scopes: ['agent.view', 'agent.manage_classes', 'limit.view', 'limit.modify'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
});
test('failed catalogue refresh is unavailable, not empty, and retains the draft for retry', async () => {
  catalogue([cls('a')], new Error('Catalogue unavailable'), [cls('a')]);
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Draft class' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText(/Agent classes could not be loaded/i)).toBeTruthy();
  expect(screen.queryByText('No agent classes yet')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByLabelText('Class name')).toHaveProperty('value', 'Draft class');
});
test('late limit results never appear under the newly selected class', async () => {
  const old = deferred();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a'), cls('b')])
      : url.includes('/agent-class/a?')
        ? old.promise
        : Promise.resolve(page([])),
  );
  render(<AgentClassesScreen />);
  await screen.findByText('Class a');
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
  await limitsRead();
  await act(async () => {
    old.resolve(page([{ ...limit('old-limit'), limitProfileCode: 'OLD_PROFILE' }]));
    await old.promise;
  });
  expect(screen.queryByText('Old profile')).toBeNull();
  expect(screen.getByText('No limits set for this class yet.')).toBeTruthy();
});
test('missing optimistic limit version is not invented for an action', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(page([{ ...limit('limit'), version: undefined }])),
  );
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  expect(await screen.findByText('Synthetic profile')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Switch off' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(ApiClient.patch).not.toHaveBeenCalled();
});
test('a changed catalogue version preserves the draft but blocks saving it as current', async () => {
  catalogue([cls('a')], [{ ...cls('a'), version: 3 }]);
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Draft class' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(
    await screen.findByText(
      /Someone else changed this class\. Close it and open it again before saving\./i,
    ),
  ).toBeTruthy();
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Draft class');
  expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(ApiClient.patch).not.toHaveBeenCalled();
});

test('class limits paginate using backend metadata and never display another class assignment', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(
          url.includes('page=2')
            ? page([{ ...limit('second'), limitProfileCode: 'SECOND_PROFILE' }], 2, 21)
            : page([limit('first')], 1, 21),
        ),
  );
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  expect(await screen.findByText('Page 1 of 2 · 21 limits')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Second profile')).toBeTruthy();
  expect(screen.queryByText('Synthetic profile')).toBeNull();
  expect(ApiClient.get).toHaveBeenCalledWith(
    '/internal/limit-assignments/agent-class/a?page=2&limit=20',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(await screen.findByText('Synthetic profile')).toBeTruthy();
});
test('rejects class limit pages containing another class and does not offer row actions', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(page([limit('foreign', 'b')])),
  );
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  expect(await screen.findByText(/The limits for this class could not be read\./i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Switch off' })).toBeNull();
});
test('rejects an unrelated class limit create receipt and retains the profile code', async () => {
  catalogue([cls('a')]);
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...limit('new', 'b'),
    limitProfileCode: 'NEW_PROFILE',
  });
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'new_profile' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  expect(await screen.findByText(/We could not confirm it\. Check the class limits/)).toBeTruthy();
  expect(screen.queryByText(/New profile now applies to Class a/)).toBeNull();
  expect(screen.getByLabelText('Give limits')).toHaveProperty('value', 'new_profile');
});
test('confirms a matching class limit create receipt even when refresh fails', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.reject(new Error('Limits unavailable')),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...limit('new'),
    limitProfileCode: 'NEW_PROFILE',
  });
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'NEW_PROFILE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  expect(await screen.findByText(/New profile now applies to Class a/)).toBeTruthy();
  expect(await screen.findByText('Limits unavailable')).toBeTruthy();
  expect(screen.getByLabelText('Give limits')).toHaveProperty('value', '');
});
test('rejects an unrelated toggle receipt, hides stale row and requires a reload', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(page([limit('first')])),
  );
  (ApiClient.patch as jest.Mock).mockResolvedValue(limit('other', 'a', 2, false));
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.click(await screen.findByRole('button', { name: 'Switch off' }));
  expect(
    await screen.findByText(/We could not confirm it\. Refresh and check before you try again\./i),
  ).toBeTruthy();
  expect(screen.queryByText(/switched off/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Switch off' })).toBeNull();
});
test('confirms a matching toggle receipt and reloads its selected page', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(
          url.includes('page=2') ? page([limit('second')], 2, 21) : page([limit('first')], 1, 21),
        ),
  );
  (ApiClient.patch as jest.Mock).mockResolvedValue(limit('second', 'a', 2, false));
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Switch off' }));
  expect(await screen.findByText(/Synthetic profile: switched off/)).toBeTruthy();
  expect(
    (ApiClient.get as jest.Mock).mock.calls.filter(([url]) => url.includes('page=2')),
  ).toHaveLength(2);
});
test('blocks concurrent class save while a class limit write is pending', async () => {
  const pending = deferred();
  catalogue([cls('a')]);
  (ApiClient.post as jest.Mock).mockReturnValue(pending.promise);
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'NEW_PROFILE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(ApiClient.patch).not.toHaveBeenCalled();
  await act(async () => {
    pending.resolve({ ...limit('new'), limitProfileCode: 'NEW_PROFILE' });
    await pending.promise;
  });
});
test('a session change clears class drafts and ignores a late class limit write', async () => {
  const pending = deferred();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes' ? Promise.resolve([cls('a')]) : Promise.resolve(page([])),
  );
  (ApiClient.post as jest.Mock).mockReturnValue(pending.promise);
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'NEW_PROFILE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, sessionId: 'another-session' } : null,
    })),
  );
  await act(async () => {
    pending.resolve({ ...limit('new'), limitProfileCode: 'NEW_PROFILE' });
    await pending.promise;
  });
  expect(screen.queryByText(/New profile now applies to Class a/)).toBeNull();
  expect(screen.queryByLabelText('Give limits')).toBeNull();
});
test('read-only governance cannot create or modify classes and class limits', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal
        ? { ...state.principal, scopes: ['agent.view', 'limit.view'] }
        : null,
    })),
  );
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(page([limit('first')])),
  );
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'View' }));
  await limitsRead();
  expect(await screen.findByText('Synthetic profile')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New agent class' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Switch off' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add limit' })).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});
test('an unrelated class update receipt cannot confirm a save', async () => {
  catalogue([cls('a')]);
  (ApiClient.patch as jest.Mock).mockResolvedValue({
    ...cls('b'),
    name: 'Draft class',
    version: 3,
  });
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Draft class' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(
    await screen.findByText(/We could not confirm that the last change was saved/),
  ).toBeTruthy();
  expect(screen.queryByText(/saved at version/)).toBeNull();
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Draft class');
});

test('switching class or closing a dirty editor requires explicit discard', async () => {
  catalogue([cls('a'), cls('b')]);
  render(<AgentClassesScreen />);
  await screen.findByText('Class a');
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Local edits' } });
  screen.getAllByRole('button', { name: 'Edit' })[1].focus();
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
  await limitsRead();
  expect(screen.getByRole('group', { name: 'Discard class changes' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Local edits');
  expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Edit' })[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Back to classes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
  expect(screen.queryByLabelText('Class name')).toBeNull();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});
test('unconfirmed class save blocks retry until refresh and explicit reselection', async () => {
  catalogue([cls('a')]);
  (ApiClient.patch as jest.Mock).mockResolvedValue({
    ...cls('b'),
    name: 'Local edits',
    version: 3,
  });
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Local edits' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(
    await screen.findByText(/We could not confirm that the last change was saved/),
  ).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByRole('button', { name: 'I have checked it' });
  expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'I have checked it' }));
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Local edits');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'I have checked it' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await limitsRead();
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Class a');
  expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  confirm.mockRestore();
});
test('readOnlyPrincipal overrides mutation scopes in the class workspace', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
    })),
  );
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a')])
      : Promise.resolve(page([limit('first')])),
  );
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'View' }));
  await limitsRead();
  await screen.findByText('Synthetic profile');
  expect(screen.queryByRole('button', { name: 'New agent class' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add limit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Switch off' })).toBeNull();
});
test('an unconfirmed limit assignment blocks retry even after selecting another class', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/internal/agents/classes'
      ? Promise.resolve([cls('a'), cls('b')])
      : Promise.resolve(page([])),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    ...limit('wrong', 'b'),
    limitProfileCode: 'NEW_PROFILE',
  });
  render(<AgentClassesScreen />);
  await screen.findByText('Class a');
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'NEW_PROFILE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  await screen.findByText(/We could not confirm it\. Check the class limits/);
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
  await limitsRead();
  fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
  expect((screen.getByRole('button', { name: 'Add limit' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  await limitsRead();
  await screen.findByRole('button', { name: 'I have checked them' });
  expect((screen.getByRole('button', { name: 'Add limit' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'I have checked them' }));
  expect((screen.getByRole('button', { name: 'Add limit' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('class edits are frozen and duplicate saves are blocked while a write is pending', async () => {
  const pending = deferred();
  catalogue([cls('a')]);
  (ApiClient.patch as jest.Mock).mockReturnValue(pending.promise);
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'New name' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Saving…' }));
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Class name').matches(':disabled')).toBe(true);
  await act(async () => {
    pending.resolve({ ...cls('a'), name: 'New name', version: 3 });
    await pending.promise;
  });
});

test('class draft and unconfirmed outcome report a guard and request browser unload warning', async () => {
  const report = jest.fn();
  catalogue([cls('a')]);
  (ApiClient.patch as jest.Mock).mockResolvedValue({ ...cls('b'), version: 3, name: 'Local' });
  render(<AgentClassesScreen onClassGuardChange={report} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Local' } });
  expect(report).toHaveBeenLastCalledWith(true, false);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText(/We could not confirm that the last change was saved/);
  expect(report).toHaveBeenLastCalledWith(true, false);
  fireEvent.click(screen.getByRole('button', { name: 'Back to classes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
  expect(screen.queryByLabelText('Class name')).toBeNull();
  expect(report).toHaveBeenLastCalledWith(true, false);
  expect(screen.getByText(/We could not confirm that the last change was saved/)).toBeTruthy();
});

test('failed catalogue review cannot clear an uncertain class write', async () => {
  catalogue([cls('a')], new Error('offline'));
  (ApiClient.patch as jest.Mock).mockResolvedValue({ ...cls('b'), version: 3, name: 'Local' });
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Local' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText(/We could not confirm that the last change was saved/);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText(/Agent classes could not be loaded/i);
  expect(screen.queryByRole('button', { name: 'I have checked it' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
});

test('a write-only class limit principal may acknowledge externally authorized review', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal
        ? { ...state.principal, scopes: ['agent.view', 'limit.modify'] }
        : null,
    })),
  );
  catalogue([cls('a')]);
  (ApiClient.post as jest.Mock).mockResolvedValue({});
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'View' }));
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Give limits'), {
    target: { value: 'NEW_PROFILE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add limit' }));
  await screen.findByText(/We could not confirm it\. Check the class limits/);
  expect((screen.getByRole('button', { name: 'Add limit' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'I have checked them' }));
  expect((screen.getByRole('button', { name: 'Add limit' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(ApiClient.get).toHaveBeenCalledTimes(1);
});

test('shell warns before discarding an Agent class draft', async () => {
  const { Layout } = await import('../src/screens/authenticated/Layout');
  catalogue([cls('a')]);
  useAuthStore.setState({ isAuthenticated: true });
  const view = render(<Layout />);
  fireEvent.click(view.getByTestId('nav-agentClasses'));
  fireEvent.click(await view.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  fireEvent.change(view.getByLabelText('Class name'), { target: { value: 'Local class' } });
  fireEvent.click(view.getByTestId('nav-dashboard'));
  expect(view.getByRole('dialog', { name: 'Leave Agent class review?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect(view.getByLabelText('Class name')).toHaveProperty('value', 'Local class');
  fireEvent.click(view.getByTestId('nav-dashboard'));
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(view.queryByLabelText('Class name')).toBeNull();
});

test('class catalogue filters returned data without discarding an open draft or mutating records', async () => {
  catalogue([cls('a'), { ...cls('b'), isActive: false }]);
  render(<AgentClassesScreen />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]);
  await limitsRead();
  fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Unsaved draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
  expect(within(screen.getByRole('table')).queryByText('Class a')).toBeNull();
  expect(screen.getByText('Class b')).toBeTruthy();
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Unsaved draft');
  fireEvent.change(screen.getByLabelText('Find a class'), {
    target: { value: 'missing' },
  });
  expect(screen.getByText('No class matches')).toBeTruthy();
  expect(screen.getByLabelText('Class name')).toHaveProperty('value', 'Unsaved draft');
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});

test('governed editor groups its existing controls and keeps errors visible in context', async () => {
  catalogue([cls('a')]);
  (ApiClient.patch as jest.Mock).mockRejectedValue(new Error('Synthetic update failure'));
  render(<AgentClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await limitsRead();
  const editor = screen.getByRole('region', { name: 'Agent class details' });
  expect(within(editor).getByRole('region', { name: 'Class details' })).toBeTruthy();
  expect(
    within(editor).getByRole('region', { name: 'What we ask for when registering an agent' }),
  ).toBeTruthy();
  fireEvent.change(within(editor).getByLabelText('Class name'), {
    target: { value: 'Local draft' },
  });
  fireEvent.click(within(editor).getByRole('button', { name: 'Save changes' }));
  expect(await within(editor).findByRole('alert')).toBeTruthy();
  expect(within(editor).getByLabelText('Class name')).toHaveProperty('value', 'Local draft');
});

test('G14 denied session shows the required function and requests no catalogue', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['limit.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  render(<AgentClassesScreen />);
  expect(screen.getByText('Agent classes & services is not available')).toBeTruthy();
  expect(screen.getByText(/Your role cannot see agent classes\./i)).toBeTruthy();
  expect(ApiClient.get).not.toHaveBeenCalled();
});

test('G14 successful empty catalogue is an empty state, not a failure', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue([]);
  render(<AgentClassesScreen />);
  expect(await screen.findByText('No agent classes yet')).toBeTruthy();
  expect(
    screen.getByText(
      /Create the first class\. Agents can only be registered once there is an active class\./i,
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
