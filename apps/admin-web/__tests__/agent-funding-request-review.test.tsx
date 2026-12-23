import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentFundingRequestForm } from '../src/screens/authenticated/AgentFundingRequestForm';
import { AgentFundingReviewStep } from '../src/screens/authenticated/AgentFundingReviewStep';

const formProps = (overrides: Record<string, unknown> = {}) => ({
  direction: 'DEFUND' as const,
  onDirectionChange: jest.fn(),
  amount: '0',
  onAmountChange: jest.fn(),
  reason: '',
  onReasonChange: jest.fn(),
  reference: '',
  onReferenceChange: jest.fn(),
  agentBusinessName: 'Ada Stores',
  agentReference: 'AGT-1',
  idempotencyKey: null,
  disabled: false,
  onSubmit: jest.fn(),
  submitDisabled: false,
  ...overrides,
});

test('G16 zero amount and missing reason are validation, and nothing is submitted', () => {
  const props = formProps();
  render(<AgentFundingRequestForm {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Review request' }));
  expect(screen.getByText(/Enter an amount greater than zero/)).toBeTruthy();
  expect(screen.getByText(/Enter the business reason/)).toBeTruthy();
  expect(props.onSubmit).not.toHaveBeenCalled();
});

test('G16 a valid defunding draft submits to review', () => {
  const props = formProps({ amount: '125.50', reason: 'Return excess float' });
  render(<AgentFundingRequestForm {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Review request' }));
  expect(props.onSubmit).toHaveBeenCalledTimes(1);
});

const reviewProps = (overrides: Record<string, unknown> = {}) => ({
  direction: 'DEFUND' as const,
  amountNaira: '125.50',
  amountMinor: '12550',
  reason: 'Return excess float',
  reference: '',
  agentBusinessName: 'Ada Stores',
  agentReference: 'AGT-1',
  approvalTtlSeconds: 900,
  submitterLabel: 'this operator',
  onBack: jest.fn(),
  onSubmit: jest.fn(),
  busy: false,
  disabled: false,
  ...overrides,
});

test('G19 mismatched naira and minor units cannot be attested or submitted', () => {
  const props = reviewProps({ amountMinor: '12551' });
  render(<AgentFundingReviewStep {...props} />);
  expect(screen.getByText(/do not agree/)).toBeTruthy();
  screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
  fireEvent.click(screen.getByRole('button', { name: 'Submit for independent approval' }));
  expect(props.onSubmit).not.toHaveBeenCalled();
});

test('G19 changing the instruction clears prior attestations', () => {
  const props = reviewProps();
  const view = render(<AgentFundingReviewStep {...props} />);
  screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
  view.rerender(
    <AgentFundingReviewStep
      {...reviewProps({ amountNaira: '200', amountMinor: '20000' })}
      onSubmit={props.onSubmit}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Submit for independent approval' }));
  expect(screen.getByText(/Answer all three checks to submit/)).toBeTruthy();
  expect(props.onSubmit).not.toHaveBeenCalled();
});
