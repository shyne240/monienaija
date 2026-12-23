import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  // Scope to the validation alert: the amount field's inline note repeats
  // "Enter an amount greater than zero…" outside it, so an unscoped
  // getByText matches both and throws.
  const validation = within(screen.getByRole('alert'));
  expect(validation.getByText(/Enter an amount greater than zero/)).toBeTruthy();
  expect(validation.getByText(/Enter the business reason/)).toBeTruthy();
  expect(screen.getByLabelText('Funding amount in naira').getAttribute('aria-invalid')).toBe(
    'true',
  );
  expect(screen.getByLabelText('Funding reason').getAttribute('aria-invalid')).toBe('true');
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
  screen
    .getAllByRole('checkbox')
    .forEach((box) => expect((box as HTMLInputElement).checked).toBe(true));
  view.rerender(
    <AgentFundingReviewStep
      {...reviewProps({ amountNaira: '200', amountMinor: '20000' })}
      onSubmit={props.onSubmit}
    />,
  );
  screen
    .getAllByRole('checkbox')
    .forEach((box) => expect((box as HTMLInputElement).checked).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Submit for independent approval' }));
  // Scope to the validation alert: the footer note repeats "Answer all
  // three checks to submit." outside it, so an unscoped getByText matches
  // both and throws.
  expect(
    within(screen.getByRole('alert')).getByText(/Answer all three checks to submit/),
  ).toBeTruthy();
  expect(props.onSubmit).not.toHaveBeenCalled();
});
