import React from 'react';
import { render, screen } from '@testing-library/react';

import { RewardTerms } from '../src/components/RewardTerms';

const terms = {
  productCode: 'WALLET_TRANSFER',
  currency: 'NGN',
  beneficiaryType: 'CUSTOMER',
  rewardType: 'CASHBACK',
  calculationModel: 'PERCENTAGE_MAX',
  calculationBasis: 'PRINCIPAL',
  flatRewardMinor: null,
  percentageBps: 50,
  minimumRewardMinor: null,
  maximumRewardMinor: '20000',
  customerKycLevel: 'LEVEL_2',
  campaignCode: null,
};

describe('RewardTerms', () => {
  it('shows product name with code, the percentage, and the per-reward maximum', () => {
    render(<RewardTerms terms={terms} productName="Wallet Transfer" />);
    expect(screen.getByText('Wallet Transfer (WALLET_TRANSFER)')).toBeTruthy();
    expect(screen.getByText('0.5%')).toBeTruthy();
    expect(screen.getByText('Maximum per reward')).toBeTruthy();
    expect(screen.getByText('₦200.00')).toBeTruthy();
    expect(screen.getByText("A customer")).toBeTruthy();
    expect(screen.getByText('Cashback')).toBeTruthy();
  });

  it('says plainly when the stored product code is not in the catalogue', () => {
    render(<RewardTerms terms={{ ...terms, productCode: 'OLD_P2P' }} />);
    expect(screen.getByText(/OLD_P2P/)).toBeTruthy();
    expect(screen.getByText(/No longer in the list of services\. Shown as it was saved\./i)).toBeTruthy();
  });

  it('names an inactive product and calls it inactive, never "not in the catalogue"', () => {
    render(
      <RewardTerms
        terms={{ ...terms, productCode: 'CASH_TO_CASH' }}
        productName="Cash to Cash"
        productState="INACTIVE"
      />,
    );
    expect(screen.getByText(/Cash to Cash \(CASH_TO_CASH\)/)).toBeTruthy();
    expect(
      screen.getByText(/This service is switched off, so it cannot have a reward\./i),
    ).toBeTruthy();
    expect(screen.queryByText(/Not in the product catalogue/)).toBeNull();
    // The numbers still read the same way on an inactive selection.
    expect(screen.getByText('0.5%')).toBeTruthy();
    expect(screen.getByText('₦200.00')).toBeTruthy();
  });

  it('leaves an active product unqualified', () => {
    render(<RewardTerms terms={terms} productName="Wallet Transfer" productState="ACTIVE" />);
    expect(screen.getByText('Wallet Transfer (WALLET_TRANSFER)')).toBeTruthy();
    expect(screen.queryByText(/This service is switched off, so it cannot have a reward\./i)).toBeNull();
  });

  it('renders the same numbers the stored contract holds (no rounding)', () => {
    render(<RewardTerms terms={{ ...terms, percentageBps: 1234, maximumRewardMinor: '5' }} />);
    expect(screen.getByText('12.34%')).toBeTruthy();
    expect(screen.getByText('₦0.05')).toBeTruthy();
  });
});

describe('P21 reward rule details unverified values', () => {
  it('shows invalid percentage and amount instead of omitting them', () => {
    render(
      <RewardTerms
        terms={{ ...terms, percentageBps: 'not-a-rate', maximumRewardMinor: 'not-an-amount' }}
        productName="Wallet Transfer"
      />,
    );
    expect(screen.getByText("Percentage is not correct")).toBeTruthy();
    expect(screen.getByText("Amount is not correct")).toBeTruthy();
  });

  it('does not call a malformed target untargeted', () => {
    render(<RewardTerms terms={{ ...terms, customerId: 42 }} productName="Wallet Transfer" />);
    expect(screen.getByText('Targeting could not be verified')).toBeTruthy();
    expect(screen.queryByText(/Optional\. Leave it empty to use it for everyone\. It cannot be changed later\./i)).toBeNull();
  });

  it('empty terms are a truthful empty state, not a blank panel', () => {
    render(<RewardTerms terms={{}} partial />);
    expect(screen.getByText('No reward terms recorded.')).toBeTruthy();
  });
});

describe('P18 reward terms unverified values', () => {
  it('names invalid currency, enum and min-above-max instead of guessing naira', () => {
    render(
      <RewardTerms
        terms={{
          ...terms,
          currency: 'naira!',
          beneficiaryType: { kind: 'CUSTOMER' },
          minimumRewardMinor: '30000',
          maximumRewardMinor: '20000',
        }}
        productName="Wallet Transfer"
        productState={'SOMETHING' as never}
      />,
    );
    expect(screen.getByText("Currency is not correct")).toBeTruthy();
    expect(screen.getByText('Beneficiary could not be verified')).toBeTruthy();
    expect(screen.getByText(/Product availability could not be verified/)).toBeTruthy();
    expect(screen.getAllByText('Amount currency could not be verified').length).toBeGreaterThan(0);
    expect(screen.getByText(/The smallest reward is bigger than the biggest reward\. Check the amounts\./i)).toBeTruthy();
    expect(screen.queryByText('₦200.00')).toBeNull();
  });
});
