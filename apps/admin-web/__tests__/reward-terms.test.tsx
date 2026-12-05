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
    expect(screen.getByText('Customer')).toBeTruthy();
    expect(screen.getByText('Cashback')).toBeTruthy();
  });

  it('says plainly when the stored product code is not in the catalogue', () => {
    render(<RewardTerms terms={{ ...terms, productCode: 'OLD_P2P' }} />);
    expect(screen.getByText(/OLD_P2P/)).toBeTruthy();
    expect(screen.getByText(/no longer in the product catalogue/)).toBeTruthy();
  });

  it('renders the same numbers the stored contract holds (no rounding)', () => {
    render(<RewardTerms terms={{ ...terms, percentageBps: 1234, maximumRewardMinor: '5' }} />);
    expect(screen.getByText('12.34%')).toBeTruthy();
    expect(screen.getByText('₦0.05')).toBeTruthy();
  });
});
