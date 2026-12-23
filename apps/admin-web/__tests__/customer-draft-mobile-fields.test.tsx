import React from 'react';
import { render, screen } from '@testing-library/react';
import { CustomerDraftOverviewCards } from '../src/screens/authenticated/CustomerDraftOverviewCards';
import { CustomerMobileOverview } from '../src/screens/authenticated/CustomerMobileOverview';
import { CustomerCountrySelect } from '../src/screens/authenticated/CustomerFormFields';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../src/screens/authenticated/CountrySelect', () => ({
  CountrySelect: (props: { value: string; ariaLabel: string }) => (
    <div data-testid="country-select" data-value={props.value} aria-label={props.ariaLabel} />
  ),
}));

const draftProps = {
  customer: { id: 'cust-1', status: 'DRAFT', displayName: 'Ada Lovelace' } as never,
  phoneVerified: null,
  walletCount: -1,
  eligibilityStatus: 42 as never,
  operatingRefusal: false,
  transactionRead: { state: 'nonEmpty', rowCount: 0, total: 0 } as never,
  onContinueContact: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({
    isAuthenticated: true,
    sessionId: 's',
    principal: {
      type: 'OPERATOR',
      principalId: 'x',
      sessionId: 's',
      audience: 'workforce-admin',
      roles: [],
      scopes: [
        'customer.view',
        'customer.view_address',
        'customer.view_contact_methods',
        'customer.view_identity_documents',
      ],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    } as never,
  });
});

test('C22 malformed saved-draft rows are unverified, never saved or empty', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url.endsWith('/profile')) return { displayName: 'Ada Lovelace' };
    if (url.endsWith('/addresses')) return [{ isPrimary: true }];
    if (url.endsWith('/contact-methods')) return [{ id: 'c1', type: 'EMAIL', isPrimary: true }];
    if (url.endsWith('/identity-documents')) return [{ id: 'i1' }, { id: 'i1' }];
    throw new Error(`unexpected ${url}`);
  });
  render(<CustomerDraftOverviewCards {...draftProps} />);
  expect(await screen.findByRole('button', { name: 'Reload saved draft' })).toBeTruthy();
  expect(screen.queryByText('Saved as data only')).toBeNull();
  expect(screen.getAllByText('Could not be verified').length).toBeGreaterThanOrEqual(2);
  // An email contact is not a phone contact, and a malformed wallet/eligibility read is
  // unavailable rather than a negative wallet count or a guessed decision.
  expect(screen.getByText('Not recorded')).toBeTruthy();
  expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText(/Transaction activity could not be verified/)).toBeTruthy();
});

test('C22 a pending saved-draft read is loading, never unavailable or not recorded', () => {
  (ApiClient.get as jest.Mock).mockImplementation(() => new Promise(() => undefined));
  render(
    <CustomerDraftOverviewCards
      {...draftProps}
      walletCount={null}
      eligibilityStatus={null}
      transactionRead={{ state: 'loading' }}
    />,
  );
  expect(screen.getByText('Loading the saved draft…')).toBeTruthy();
  expect(screen.getAllByText('Loading…').length).toBeGreaterThanOrEqual(3);
  expect(screen.queryByText('Saved as data only')).toBeNull();
});

test('M01 unverified mobile values are unavailable, never blank or assumed', () => {
  render(
    <CustomerMobileOverview
      customerType=""
      customerStatus="ACTIVE"
      phoneLine=""
      readinessLine=""
      nextServicingTitle=""
      nextServicingDetail=""
      showReviewEnrolment={false}
      onReviewEnrolment={jest.fn()}
      walletCurrency="naira"
      walletBalance=""
      latestTransaction={{ reference: '', type: 'TRANSFER', amount: 'NGN 10', state: 'POSTED' }}
      transactionsNote=""
      onOpenActivity={jest.fn()}
    />,
  );
  expect(screen.getByText('ACTIVE')).toBeTruthy();
  expect(screen.getByText('Next servicing task unavailable')).toBeTruthy();
  expect(screen.getByText(/latest transaction could not be verified/)).toBeTruthy();
  expect(screen.queryByText('NGN 10')).toBeNull();
  expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(4);
});

test('M01 a verified latest transaction shows its reference for reopening', () => {
  render(
    <CustomerMobileOverview
      customerType="Individual"
      customerStatus="ACTIVE"
      phoneLine="Verified phone"
      readinessLine="Ready"
      nextServicingTitle="Review"
      nextServicingDetail="Check the record"
      showReviewEnrolment={false}
      onReviewEnrolment={jest.fn()}
      walletCurrency="ngn"
      walletBalance="NGN 10.00"
      latestTransaction={{
        reference: 'TXN-123',
        type: 'TRANSFER',
        amount: 'NGN 10.00',
        state: 'POSTED',
      }}
      transactionsNote={null}
      onOpenActivity={jest.fn()}
    />,
  );
  expect(screen.getByText('NGN wallet')).toBeTruthy();
  expect(screen.getByText('TXN-123')).toBeTruthy();
});

test('C11 an unrecognised country code is validation, never a selected country', () => {
  const { rerender } = render(
    <CustomerCountrySelect id="country" label="Country" value="ZZZ" onChange={jest.fn()} />,
  );
  expect(screen.getByText('Select a valid country.')).toBeTruthy();
  expect(screen.getByTestId('country-select').getAttribute('data-value')).toBe('');
  rerender(<CustomerCountrySelect id="country" label="Country" value="NGA" onChange={jest.fn()} />);
  expect(screen.queryByText('Select a valid country.')).toBeNull();
  expect(screen.getByTestId('country-select').getAttribute('data-value')).toBe('NG');
});
