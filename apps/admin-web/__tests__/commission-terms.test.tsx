import React from 'react';
import { render, screen } from '@testing-library/react';
import { CommissionTerms } from '../src/components/CommissionTerms';

const terms = {
  productCode: 'WALLET_TRANSFER',
  currency: 'NGN',
  recipientType: 'AGENT',
  calculationModel: 'PERCENTAGE',
  calculationBasis: 'PRINCIPAL',
  percentageBps: 100,
  priority: 1,
  isActive: true,
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  effectiveTo: null,
};

test('P20 commission details show the recorded terms', () => {
  render(<CommissionTerms terms={terms} names={{ product: 'Wallet Transfer' }} />);
  expect(screen.getByText('Wallet Transfer')).toBeTruthy();
  expect(screen.getByText('1.00%')).toBeTruthy();
  expect(screen.getByText('Open-ended')).toBeTruthy();
});

test('P20 malformed active, priority and window values are not shown as No, a number or open-ended', () => {
  render(
    <CommissionTerms
      terms={{ ...terms, isActive: 'yes', priority: { value: 1 }, effectiveTo: 42 }}
    />,
  );
  expect(screen.getByText("Everyone")).toBeTruthy();
  expect(screen.getByText("Not correct")).toBeTruthy();
  expect(screen.getByText(/The dates are not correct/i)).toBeTruthy();
  expect(screen.queryByText('Open-ended')).toBeNull();
  expect(document.body.textContent).not.toContain('[object Object]');
});

test('P20 multiple recorded targets are all shown and flagged unverified', () => {
  render(<CommissionTerms terms={{ ...terms, agentId: 'agent-1', agentClassId: 'class-1' }} />);
  expect(screen.getByText('agent-1')).toBeTruthy();
  expect(screen.getByText('class-1')).toBeTruthy();
  expect(screen.getByText(/More than one target is recorded/)).toBeTruthy();
});
