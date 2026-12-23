import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AgentOnboardingPreActivationPanel } from '../src/components/AgentOnboardingPreActivationPanel';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn() } }));
const get = ApiClient.get as jest.Mock;
const agentClass = {
  id: 'cls-1',
  code: 'STD',
  name: 'Standard Agent',
  isActive: true,
  applicableServices: ['CASH_IN'],
};
const missingPreview = {
  fee: { status: 'MISSING' },
  commission: { status: 'MISSING' },
};

beforeEach(() => jest.resetAllMocks());

test('G07 a malformed limits read is an error, never no-limit-profile, and reload recovers', async () => {
  let limitsReads = 0;
  get.mockImplementation((path: string) => {
    if (path.startsWith('/internal/limit-assignments/')) {
      limitsReads += 1;
      return Promise.resolve(limitsReads === 1 ? { data: 'not-a-list' } : []);
    }
    return Promise.resolve(missingPreview);
  });
  render(<AgentOnboardingPreActivationPanel agentClassId="cls-1" agentClass={agentClass} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show configuration detail' }));
  expect(await screen.findByText(/Limits could not be read/)).toBeTruthy();
  expect(screen.queryByText(/No active limit profile is assigned/)).toBeNull();
  expect(screen.queryByTestId('pre-activation-gaps')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload effective limits' }));
  // Exact EmptyState title: the NO_EFFECTIVE_LIMITS gap detail repeats the same
  // sentence, so a substring regex matches both elements.
  expect(
    await screen.findByText(
      'No active limit profile is assigned to this class. Limit-governed operations cannot resolve a profile — this is NOT the same as unlimited.',
    ),
  ).toBeTruthy();
  expect(screen.getByText(/limit-assignment read succeeded/)).toBeTruthy();
  expect(screen.getByTestId('pre-activation-gaps').textContent).toContain('NO_EFFECTIVE_LIMITS');
});

test('G07 an unverified fee preview errors instead of reading forever', async () => {
  get.mockImplementation((path: string) =>
    path.startsWith('/internal/limit-assignments/')
      ? Promise.resolve([{ limitProfileCode: 'STD-DAILY', isActive: true }])
      : Promise.resolve({ fee: { status: 'RESOLVED' }, commission: { status: 'MISSING' } }),
  );
  render(<AgentOnboardingPreActivationPanel agentClassId="cls-1" agentClass={agentClass} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show configuration detail' }));
  // The unverified-preview error renders in both the fee and commission cells,
  // so scope the query to the fee cell instead of matching the whole panel.
  expect(
    await within(screen.getByTestId('pre-activation-fee-CASH_TO_WALLET')).findByText(
      /Preview response could not be verified/,
    ),
  ).toBeTruthy();
  expect(screen.getByTestId('pre-activation-fee-CASH_TO_WALLET').textContent).not.toContain(
    'reading…',
  );
  expect(screen.getByTestId('pre-activation-commission-CASH_TO_WALLET').textContent).toContain(
    'Preview response could not be verified.',
  );
});

test('G07 a catalogue row for another class is never shown as this application class', async () => {
  get.mockResolvedValue([]);
  render(
    <AgentOnboardingPreActivationPanel
      agentClassId="cls-1"
      agentClass={{ ...agentClass, id: 'cls-other', name: 'Other Agent' }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show configuration detail' }));
  expect(await screen.findByText(/not in the loaded catalogue/)).toBeTruthy();
  expect(screen.queryByText(/Other Agent/)).toBeNull();
  expect(get.mock.calls.some(([path]) => String(path).includes('effective-preview'))).toBe(false);
});
