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
  fireEvent.click(screen.getByRole('button', { name: "Show details" }));
  expect(await screen.findByText(/The limits could not be read\./i)).toBeTruthy();
  expect(screen.queryByText(/This class has no limits yet\. That does not mean unlimited: services that need a limit will not work\./i)).toBeNull();
  expect(screen.queryByTestId('pre-activation-gaps')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: "Refresh limits" }));
  // Exact EmptyState title: the NO_EFFECTIVE_LIMITS gap detail repeats the same
  // sentence, so a substring regex matches both elements.
  expect(
    await screen.findByText(
      "This class has no limits yet. That does not mean unlimited: services that need a limit will not work.",
    ),
  ).toBeTruthy();
  expect(screen.getByText(/This class has no limits yet\./i)).toBeTruthy();
  expect(screen.getByTestId('pre-activation-gaps').textContent).toContain("No effective limits");
});

test('G07 an unverified fee preview errors instead of reading forever', async () => {
  get.mockImplementation((path: string) =>
    path.startsWith('/internal/limit-assignments/')
      ? Promise.resolve([{ limitProfileCode: 'STD-DAILY', isActive: true }])
      : Promise.resolve({ fee: { status: 'RESOLVED' }, commission: { status: 'MISSING' } }),
  );
  render(<AgentOnboardingPreActivationPanel agentClassId="cls-1" agentClass={agentClass} />);
  fireEvent.click(screen.getByRole('button', { name: "Show details" }));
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
  fireEvent.click(screen.getByRole('button', { name: "Show details" }));
  expect(await screen.findByText(/could not be found, so its services cannot be shown\. Do not activate yet\./i)).toBeTruthy();
  expect(screen.queryByText(/Other Agent/)).toBeNull();
  expect(get.mock.calls.some(([path]) => String(path).includes('effective-preview'))).toBe(false);
});
