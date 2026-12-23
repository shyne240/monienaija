import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CommercialApprovalInbox } from '../src/components/CommercialApprovalInbox';
import { AppliedFeeCard, type AppliedFeeItem } from '../src/components/AppliedFeeCard';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn() } }));
const history = '/internal/fee-rules/changes/applied';
const globalFee: AppliedFeeItem = {
  id: 'aa110000-0000-4000-9000-000000000001',
  version: 3,
  consumedAt: null,
  reason: 'December transfers',
  terms: {
    product: 'Wallet Transfer',
    customerClass: 'Standard',
    allCustomerClasses: false,
    institution: null,
    allInstitutions: true,
    effectiveFrom: '2026-12-15T11:00:00.000Z',
  },
};
const namedFee = {
  ...globalFee,
  id: 'aa110000-0000-4000-9000-000000000002',
  terms: { ...globalFee.terms!, allInstitutions: false, institution: 'Demo MMO' },
};

it('distinguishes similar proposals by their terms without reading saved rules or name directories; a refused refresh drops stale cards', async () => {
  let refuse = false;
  const get = ApiClient.get as jest.Mock;
  get.mockImplementation(async (url: string) => {
    if (url === '/internal/a2/workforce/approvals?status=REQUESTED') return { items: [], total: 0 };
    if (url !== history || refuse) throw Error('Cannot read applied fees.');
    return { items: [namedFee, globalFee], total: 2 };
  });
  render(<CommercialApprovalInbox canApprove canWrite={false} currentPrincipalId="checker" />);
  fireEvent.click(screen.getByRole('button', { name: 'Applied fee rules' }));
  const cards = await screen.findAllByRole('article', { name: 'Applied fee proposal' });
  expect(cards).toHaveLength(2);
  for (const row of [globalFee, namedFee]) {
    const card = within(
      screen.getByText(row.terms?.institution ?? 'All institutions').closest('article')!,
    );
    for (const label of [
      'Product',
      'Wallet Transfer',
      'Customer class',
      'Standard',
      'Institution',
      'Effective from · inclusive',
      '2026-12-15 12:00 WAT (Lagos)',
      '2026-12-15 11:00 UTC',
    ])
      expect(card.getByText(label)).toBeTruthy();
    expect(card.getByRole('link', { name: 'Open fee proposal' }).getAttribute('href')).toBe(
      `#fee/proposal/${row.id}`,
    );
    expect(card.queryByText(row.id)).toBeNull();
  }
  expect(screen.queryByRole('link', { name: 'Open saved fee rule' })).toBeNull();
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    '/internal/a2/workforce/approvals?status=REQUESTED',
    history,
  ]);
  refuse = true;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(screen.queryByText('Demo MMO')).toBeNull();
  await screen.findByRole('alert');
  expect(screen.queryByRole('link', { name: 'Open fee proposal' })).toBeNull();
});

it('distinguishes unauthorized or unrecorded labels and dates from true wildcard targets', () => {
  const view = render(
    <AppliedFeeCard
      item={{
        ...namedFee,
        terms: {
          ...namedFee.terms,
          institution: null,
          product: null,
          customerClass: null,
          allCustomerClasses: true,
          effectiveFrom: null,
        },
      }}
    />,
  );
  expect(screen.getAllByText('Name unavailable with your current access')).toHaveLength(2);
  expect(screen.getByText('All customer classes')).toBeTruthy();
  expect(screen.queryByText('All institutions')).toBeNull();
  expect(screen.getByText('Start date unavailable')).toBeTruthy();
  view.rerender(<AppliedFeeCard item={{ ...globalFee, terms: null }} />);
  expect(screen.queryByText('All customer classes')).toBeNull();
  expect(screen.getByText(/terms are unavailable/)).toBeTruthy();
});

it('P07 does not claim wildcard, version, date or link from malformed values', () => {
  render(
    <AppliedFeeCard
      item={
        {
          id: ' ',
          version: 1.5,
          consumedAt: 'not-a-date',
          reason: { text: 'x' },
          terms: {
            product: ' ',
            customerClass: 'Standard',
            allCustomerClasses: 'yes',
            institution: 'Demo MMO',
            allInstitutions: false,
            effectiveFrom: 42,
          },
        } as never
      }
    />,
  );
  expect(screen.getByText('Applied · proposal version unavailable')).toBeTruthy();
  expect(screen.getByText('Target could not be verified')).toBeTruthy();
  expect(screen.queryByText('All customer classes')).toBeNull();
  expect(screen.getByText('Invalid schedule — check the stored value')).toBeTruthy();
  expect(screen.getByText('Fee proposal link unavailable')).toBeTruthy();
  expect(screen.getByText('Applied time could not be verified')).toBeTruthy();
  expect(screen.queryByText(/Invalid Date/)).toBeNull();
});
