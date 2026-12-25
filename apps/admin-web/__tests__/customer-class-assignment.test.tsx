import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerClassAssignmentPanel } from '../src/components/CustomerClassAssignmentPanel';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const options = [
  {
    code: 'STANDARD',
    name: 'Standard',
    enabled: true,
    status: 'ACTIVE',
    configurationStatus: 'CONFIGURED',
  },
  {
    code: 'PREMIUM',
    name: 'Premium',
    enabled: true,
    status: 'ACTIVE',
    configurationStatus: 'CONFIGURED',
  },
  {
    code: 'NOT_READY',
    name: 'Unavailable',
    enabled: false,
    status: 'ACTIVE',
    configurationStatus: 'NOT_CONFIGURED',
  },
];
const current = { classCode: 'STANDARD', className: 'Standard', version: 4 };
const history = [
  {
    classCode: 'STANDARD',
    assignmentVersion: 4,
    isActive: true,
    reason: 'Initial assignment',
    createdAt: '2026-01-01',
  },
];
beforeEach(() => {
  jest.resetAllMocks();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/history') ? history : path.endsWith('/class') ? current : options,
    ),
  );
});

test('shows class and history without edit controls for a viewer', async () => {
  render(<CustomerClassAssignmentPanel customerId="one" canManage={false} />);
  expect(await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' })).toBeTruthy();
  fireEvent.click(screen.getByText('Assignment history'));
  expect(screen.getByText(/Initial assignment/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Assign class' })).toBeNull();
});

test('submits the visible assignment version and requires refresh after conflict', async () => {
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('conflict'));
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  expect(screen.queryByRole('option', { name: 'Unavailable (NOT_READY)' })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Class/i), { target: { value: 'PREMIUM' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Upgrade' } });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class' }));
  await screen.findByRole('alert');
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/customers/one/class', {
    classCode: 'PREMIUM',
    reason: 'Upgrade',
    expectedVersion: 4,
  });
  expect(screen.queryByRole('button', { name: 'Assign class' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  await screen.findByRole('button', { name: 'Assign class' });
});

test('late assignment response cannot overwrite the next customer', async () => {
  let finish!: () => void;
  (ApiClient.post as jest.Mock).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  fireEvent.change(screen.getByLabelText(/Class/i), { target: { value: 'PREMIUM' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Upgrade' } });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class' }));
  view.rerender(<CustomerClassAssignmentPanel customerId="two" canManage />);
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  const callsBefore = (ApiClient.get as jest.Mock).mock.calls.length;
  await act(async () => {
    finish();
    await Promise.resolve();
  });
  await waitFor(() => expect((ApiClient.get as jest.Mock).mock.calls.length).toBe(callsBefore));
  expect(screen.getByText('Currently: Standard (STANDARD)', { selector: 'p' })).toBeTruthy();
});

test('a tier-default class is named as the effective class, not reported as unresolved', async () => {
  // The reported defect: the review panel said `STANDARD — Standard (TIER_DEFAULT)` while this
  // card said "Unresolved class" for the same customer in the same response.
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/history')
        ? []
        : path.endsWith('/class')
          ? {
              classCode: 'STANDARD',
              className: 'Standard',
              version: 0,
              source: 'TIER_DEFAULT',
              resolution: 'TIER_DEFAULT',
              explicitStaffAssignment: false,
            }
          : options,
    ),
  );
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  expect(await screen.findByText('Currently: Standard (STANDARD) — tier default')).toBeTruthy();
  expect(screen.queryByText(/This customer has no class now/i)).toBeNull();
  // Both facts: it comes from the tier default, and nobody assigned it explicitly.
  expect(screen.getByText(/Applied automatically from the approved tier default\. Staff have not changed it\./i)).toBeTruthy();
  // The operator must be able to tell that nothing is expected of them here — and that this
  // promise is about the class only, never about eligibility, activation or limits.
  expect(screen.getByText(/Nothing to do\. Their KYC level already gives them a class\. Change it only if they need a different one\./i)).toBeTruthy();
  expect(screen.queryByText(/^Action needed/)).toBeNull();
  expect(screen.queryByText(/^No action needed:/)).toBeNull();
  expect(screen.getByRole('option', { name: "Choose a class" })).toBeTruthy();
});

test('an explicit staff assignment is attributed to staff, not to the tier default', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/history')
        ? [{ ...history[0], classCode: 'PREMIUM', assignmentVersion: 5 }]
        : path.endsWith('/class')
          ? {
              classCode: 'PREMIUM',
              className: 'Premium',
              version: 5,
              source: 'SWITCH',
              resolution: 'ASSIGNMENT',
              explicitStaffAssignment: true,
            }
          : options,
    ),
  );
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  expect(await screen.findByText('Currently: Premium (PREMIUM) — staff switch')).toBeTruthy();
  expect(screen.getByText('Assigned to this customer by staff.')).toBeTruthy();
  expect(screen.queryByText(/no explicit assignment/)).toBeNull();
  expect(screen.getByText(/Nothing to do\. Their KYC level already gives them a class\. Change it only if they need a different one\./i)).toBeTruthy();
});

test('"Unresolved class" is kept for the customer with no class in force at all', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(path.endsWith('/history') ? [] : path.endsWith('/class') ? null : options),
  );
  render(<CustomerClassAssignmentPanel customerId="one" canManage={false} />);
  expect(
    await screen.findByText("This customer has no class now"),
  ).toBeTruthy();
  expect(screen.queryByText(/Staff have made no explicit assignment/)).toBeNull();
  // This is the one state where the operator is being asked to act.
  expect(screen.getByText(/They use the fees and limits for everyone\. Give a class only if they need different ones\./i)).toBeTruthy();
  expect(screen.queryByText(/Nothing to do\. Their KYC level already gives them a class\. Change it only if they need a different one\./i)).toBeNull();
});

test('a successful switch tells the workspace to reload the panels that resolve the class', async () => {
  // Without this the card would show the new class while the registration review kept the old one.
  (ApiClient.post as jest.Mock).mockResolvedValue({});
  const onClassChanged = jest.fn();
  render(
    <CustomerClassAssignmentPanel customerId="one" canManage onClassChanged={onClassChanged} />,
  );
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  fireEvent.change(screen.getByLabelText(/Class/i), { target: { value: 'PREMIUM' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Upgrade' } });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class' }));
  await waitFor(() => expect(onClassChanged).toHaveBeenCalledTimes(1));
});

test('a refused switch does not claim the class changed', async () => {
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('conflict'));
  const onClassChanged = jest.fn();
  render(
    <CustomerClassAssignmentPanel customerId="one" canManage onClassChanged={onClassChanged} />,
  );
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  fireEvent.change(screen.getByLabelText(/Class/i), { target: { value: 'PREMIUM' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Upgrade' } });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class' }));
  await screen.findByRole('alert');
  expect(onClassChanged).not.toHaveBeenCalled();
});

test('an unexpected effective-class envelope is reported as unresolved, never printed', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/history')
        ? history
        : // Right shape of transport, wrong shape of payload: what a partially deployed backend,
          // a proxy error envelope, or a version skew actually returns.
          path.endsWith('/class')
          ? { unexpected: 'shape', version: 'not-a-number' }
          : options,
    ),
  );

  render(<CustomerClassAssignmentPanel customerId="c1" canManage={false} />);

  await screen.findByText(/This customer has no class now/i);
  // The defect this pins: the panel used to interpolate the payload directly and render the
  // literal string "Currently: undefined (undefined)" — a real-looking class with no name.
  expect(screen.queryByText(/Currently:/)).toBeNull();
  expect(document.body.textContent).not.toContain('undefined');
});

test('C16 review keeps current class, requested class and effect together before sending', async () => {
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  const review = screen.getByRole('group', { name: "New class" });
  expect(review.textContent).toMatch(/Current class\s*Standard \(STANDARD\)/);
  expect(review.textContent).toMatch(/Requested class\s*No class selected/);
  fireEvent.change(screen.getByLabelText(/New class/i), { target: { value: 'PREMIUM' } });
  expect(review.textContent).toMatch(/Requested class\s*Premium \(PREMIUM\)/);
  expect(review.textContent).toMatch(/Pricing effect\s*Use applicable configured rules/);
  expect(review.textContent).toMatch(/Limit effect\s*Not configured · requires review/);
  expect(review.textContent).toMatch(/No default limits or fees/);
  // Selecting a class alone must never write.
  expect(ApiClient.post as jest.Mock).not.toHaveBeenCalled();
});

test('C16 malformed catalogue or history is an error with reload, never an empty class list', async () => {
  let malformed = true;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/history')
        ? malformed
          ? [{ classCode: 'STANDARD' }]
          : history
        : path.endsWith('/class')
          ? current
          : options,
    ),
  );
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('No assignments recorded.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Assign class' })).toBeNull();
  malformed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(await screen.findByRole('button', { name: 'Assign class' })).toBeTruthy();
});

test('C16 a denied class read is denied, not a generic failure with retry', async () => {
  (ApiClient.get as jest.Mock).mockRejectedValue(
    Object.assign(new Error('Forbidden'), { status: 403 }),
  );
  render(<CustomerClassAssignmentPanel customerId="one" canManage={false} />);
  expect(await screen.findByText(/Your role cannot see customer classes/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  expect(screen.queryByText(/This customer has no class now/i)).toBeNull();
});

test('C16 submitting without a target or reason is validation and sends no write', async () => {
  render(<CustomerClassAssignmentPanel customerId="one" canManage />);
  await screen.findByText('Currently: Standard (STANDARD)', { selector: 'p' });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class' }));
  expect(await screen.findByText(/Select a target class/)).toBeTruthy();
  expect(screen.getByText(/reason of at least 3 characters/)).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
