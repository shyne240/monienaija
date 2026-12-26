import React from 'react';
import { Pressable, StyleSheet, TextInput } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { AmountInput } from '../src/components/AmountInput';
import { Button } from '../src/components/Button';
import { CashInProgress } from '../src/components/CashInProgress';
import { Input } from '../src/components/Input';
import { TransactionRow } from '../src/components/TransactionRow';
import { brand } from '../src/theme';
import { maskPhoneLikeDigits } from '../src/utils/presentation';
import type { AgentHistoryItem } from '../src/services/agent-api';

/**
 * Shared-layer redesign guards: label association + ref forwarding (focus-on-error),
 * board Button/AmountInput palette, TransactionRow direction/pill/masking,
 * CashInProgress complete step, and phone masking semantics.
 */

function flatten(style: unknown): Record<string, unknown> {
  return (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
}

describe('maskPhoneLikeDigits', () => {
  test('masks 9+ digit runs, keeps first 3 and last 4', () => {
    expect(maskPhoneLikeDigits('08030000099')).toBe('080 *** 0099');
    expect(maskPhoneLikeDigits('call +234 803 000 0099 now')).toBe('call 234 *** 0099 now');
    expect(maskPhoneLikeDigits('Customer · beneficiary 8098765000')).toBe(
      'Customer · beneficiary 809 *** 5000',
    );
  });

  test('leaves transfer numbers, amounts, references and dates alone', () => {
    expect(maskPhoneLikeDigits('000042')).toBe('000042');
    expect(maskPhoneLikeDigits('₦1,500.00 NGN')).toBe('₦1,500.00 NGN');
    expect(maskPhoneLikeDigits('CASH_OUT-w2c-mxi6ze6w-46810171')).toBe(
      'CASH_OUT-w2c-mxi6ze6w-46810171',
    );
    expect(maskPhoneLikeDigits('already masked 080 *** 0099')).toBe('already masked 080 *** 0099');
  });
});

describe('Input accessibility + ref', () => {
  test('derives accessibilityLabel from label and links error text', () => {
    const { getByTestId, getByText } = render(
      <Input label="Sender phone" error="Enter a valid number" value="" testID="field" />,
    );
    const field = getByTestId('field');
    expect(field.props.accessibilityLabel).toBe('Sender phone');
    expect(field.props.accessibilityHint).toBe('Enter a valid number');
    expect(field.props['aria-invalid']).toBe(true);
    const describedBy = field.props['aria-describedby'];
    expect(describedBy).toBeTruthy();
    expect(getByText('Enter a valid number').props.nativeID).toBe(describedBy);
    expect(field.props.accessibilityLabelledBy).toBe(getByText('Sender phone').props.nativeID);
  });

  test('caller accessibilityLabel wins over the derived label', () => {
    const { getByTestId } = render(
      <Input label="Account number" accessibilityLabel="Account number, 10 digits" value="" testID="f" />,
    );
    expect(getByTestId('f').props.accessibilityLabel).toBe('Account number, 10 digits');
  });

  test('forwards ref to the TextInput for focus-on-error', () => {
    const ref = React.createRef<TextInput>();
    render(<Input ref={ref} label="Amount" value="" />);
    expect(ref.current).toBeTruthy();
    expect(typeof ref.current?.focus).toBe('function');
  });
});

describe('AmountInput brand + accessibility', () => {
  test('label association, ref forwarding, brand palette', () => {
    const ref = React.createRef<TextInput>();
    const { getByTestId, getByText, UNSAFE_getAllByType } = render(
      <AmountInput ref={ref} label="Amount to send" value="10" inputTestID="amt" onChangeValue={() => {}} />,
    );
    expect(getByTestId('amt').props.accessibilityLabel).toBe('Amount to send');
    expect(ref.current).toBeTruthy();
    expect(flatten(getByText('₦', { includeHiddenElements: true }).props.style).color).toBe(brand.green.main);
    const { View } = require('react-native');
    const framed = UNSAFE_getAllByType(View)
      .map((v: any) => flatten(v.props.style))
      .find((s: any) => s.height === 56);
    expect(framed!.borderColor).toBe(brand.border.base);
    expect(framed!.borderRadius).toBe(12);
  });
});

describe('Button board variants', () => {
  test('outline is green text on green border; press still fires', () => {
    const onPress = jest.fn();
    const { getByText, getByTestId, UNSAFE_getByType } = render(
      <Button label="Open receipt" variant="outline" onPress={onPress} testID="btn" />,
    );
    expect(flatten(getByText('Open receipt').props.style).color).toBe(brand.green.main);
    const styleFn = UNSAFE_getByType(Pressable).props.style;
    const resolved = flatten(typeof styleFn === 'function' ? styleFn({ pressed: false }) : styleFn);
    expect(resolved.borderColor).toBe(brand.green.main);
    fireEvent.press(getByTestId('btn'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('focused state (web) adds the brand focus ring', () => {
    const { UNSAFE_getByType } = render(<Button label="Done" onPress={() => {}} testID="btn" />);
    const styleFn = UNSAFE_getByType(Pressable).props.style;
    const resolved = flatten(styleFn({ pressed: false, focused: true }));
    expect(resolved.borderWidth).toBe(2);
    expect(resolved.borderColor).toBe(brand.green.dark);
  });

  test('disabled outline stays transparent with muted text', () => {
    const { getByText, UNSAFE_getByType } = render(
      <Button label="Share" variant="outline" disabled onPress={() => {}} testID="btn" />,
    );
    expect(flatten(getByText('Share').props.style).color).toBe(brand.ink.muted);
    const styleFn = UNSAFE_getByType(Pressable).props.style;
    const resolved = flatten(styleFn({ pressed: false }));
    expect(resolved.backgroundColor).toBe('transparent');
    expect(resolved.borderColor).toBe(brand.border.base);
  });
});

const historyItem = (overrides: Partial<AgentHistoryItem>): AgentHistoryItem =>
  ({
    id: 'row-1',
    type: 'CASH_IN',
    status: 'COMPLETED',
    amountMinor: '100000',
    currency: 'NGN',
    direction: 'CREDIT',
    createdAt: '2026-06-02T10:15:00.000Z',
    completedAt: null,
    reference: 'MN-REF-1',
    narration: null,
    feeMinor: '0',
    vatMinor: '0',
    counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000099' },
    commission: null,
    failureCode: null,
    failureMessage: null,
    ...overrides,
  }) as AgentHistoryItem;

describe('TransactionRow board presentation', () => {
  test('credit row: mint direction circle, mint status pill, masked beneficiary', () => {
    const { getByTestId, getByText, queryByText } = render(
      <TransactionRow item={historyItem({})} />,
    );
    expect(flatten(getByTestId('tx-direction-icon', { includeHiddenElements: true }).props.style).backgroundColor).toBe(
      brand.wash.mint,
    );
    expect(getByText('↓', { includeHiddenElements: true })).toBeTruthy();
    expect(flatten(getByTestId('tx-status').props.style).backgroundColor).toBe(brand.wash.mint);
    expect(getByText('Customer · beneficiary 080 *** 0099')).toBeTruthy();
    expect(queryByText(/08030000099/)).toBeNull();
  });

  test('debit pending row: peach circle, cream pill, reference wraps (no 1-line truncation)', () => {
    const { getByTestId, getByText } = render(
      <TransactionRow
        item={historyItem({
          direction: 'DEBIT',
          status: 'UNCLAIMED',
          reference: 'CASH_TO_CASH-very-long-reference-value-123456',
        })}
      />,
    );
    expect(flatten(getByTestId('tx-direction-icon', { includeHiddenElements: true }).props.style).backgroundColor).toBe(
      brand.wash.peach,
    );
    expect(getByText('↑', { includeHiddenElements: true })).toBeTruthy();
    expect(flatten(getByTestId('tx-status').props.style).backgroundColor).toBe(brand.wash.cream);
    expect(getByTestId('tx-reference').props.numberOfLines).toBeUndefined();
  });

  test('failed status gets peach pill; press handler preserved', () => {
    const onPress = jest.fn();
    const { getByTestId } = render(
      <TransactionRow item={historyItem({ status: 'FAILED' })} onPress={onPress} />,
    );
    expect(flatten(getByTestId('tx-status').props.style).backgroundColor).toBe(brand.wash.peach);
    fireEvent.press(getByTestId('transaction-row-row-1'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('CashInProgress', () => {
  test('complete step renders for the success screen', () => {
    const { getByLabelText, getByText, getAllByText } = render(<CashInProgress step="complete" />);
    expect(getByLabelText('Cash-in complete step')).toBeTruthy();
    expect(getAllByText('✓')).toHaveLength(2);
    expect(getByText('3')).toBeTruthy();
    expect(getByText('Complete')).toBeTruthy();
  });

  test('amount/review steps unchanged', () => {
    const { getByLabelText } = render(<CashInProgress step="review" />);
    expect(getByLabelText('Cash-in review step')).toBeTruthy();
  });
});
