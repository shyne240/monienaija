import { editDisplayedAmount, formatEditableAmount } from '../src/services/bank-amount-input';

test('groups without rounding or changing the decimal representation', () => {
  expect(formatEditableAmount('123456789012345.67')).toBe('₦123,456,789,012,345.67');
  expect(formatEditableAmount('5000.')).toBe('₦5,000.');
  expect(formatEditableAmount('1e3')).toBe('1e3');
});

test('typing, deleting separators, selection replacement and paste retain exact digits and caret', () => {
  expect(editDisplayedAmount('₦5,000.25', '₦59,000.25')).toEqual({ raw: '59000.25', caret: 3 });
  expect(editDisplayedAmount('₦59,000.25', '₦59000.25', 'Backspace')).toEqual({
    raw: '5000.25',
    caret: 2,
  });
  expect(editDisplayedAmount('₦59,000.25', '₦59000.25', 'Delete')).toEqual({
    raw: '5900.25',
    caret: 4,
  });
  expect(editDisplayedAmount('₦5,000.25', '₦5,000.75', undefined, { start: 7, end: 9 })).toEqual({
    raw: '5000.75',
    caret: 9,
  });
  expect(editDisplayedAmount('', '₦12,345.67')).toEqual({ raw: '12345.67', caret: 10 });
});

test('deleting a selected separator does not delete an adjacent digit', () => {
  expect(
    editDisplayedAmount('₦59,000.25', '₦59000.25', 'Backspace', { start: 3, end: 4 }).raw,
  ).toBe('59000.25');
});

test('malformed grouping and unexpected input never silently turn into a different amount', () => {
  expect(editDisplayedAmount('', '₦1,2').raw).toBe('₦1,2');
  expect(editDisplayedAmount('₦1,2', '₦1,23').raw).toBe('₦1,23');
  expect(editDisplayedAmount('', '1e3').raw).toBe('1e3');
  expect(editDisplayedAmount('', '1.234').raw).toBe('1.234');
});
