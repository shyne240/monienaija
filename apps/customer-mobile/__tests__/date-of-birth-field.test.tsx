import React, { useState } from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { DateOfBirthField } from '../src/components/DateOfBirthField';

const onChange = jest.fn();
function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <DateOfBirthField
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

beforeEach(() => {
  onChange.mockClear();
  jest.useFakeTimers({ now: new Date('2026-12-25T10:00:00Z') });
});
afterEach(() => jest.useRealTimers());

test('a date is chosen, shown in words and reported as YYYY-MM-DD', () => {
  const view = render(<Harness />);
  expect(view.getByText('Select your date of birth')).toBeTruthy();
  fireEvent.press(view.getByTestId('date-of-birth'));
  fireEvent.press(view.getByLabelText('Year 1991'));
  fireEvent.press(view.getByLabelText('Month March'));
  fireEvent.press(view.getByLabelText('Day 17'));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Use this date'));
  expect(onChange).toHaveBeenCalledWith('1991-03-17');
  expect(view.getByText('17 March 1991')).toBeTruthy();
});

test('scrolling a wheel selects the row it settles on', () => {
  const view = render(<Harness initial="1991-03-17" />);
  fireEvent.press(view.getByTestId('date-of-birth'));
  fireEvent(view.getByTestId('dob-month'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { y: 44 * 6 + 3 } },
  });
  expect(view.getByTestId('dob-preview').props.children).toBe('17 July 1991');
});

test('impossible and future dates cannot be chosen', () => {
  const view = render(<Harness initial="1992-01-31" />);
  fireEvent.press(view.getByTestId('date-of-birth'));
  fireEvent.press(view.getByLabelText('Month February'));
  expect(view.getByTestId('dob-preview').props.children).toBe('29 February 1992');
  fireEvent.press(view.getByLabelText('Month December'));
  fireEvent.press(view.getByLabelText('Day 31'));
  fireEvent.press(view.getByLabelText('Year 2026'));
  expect(view.getByTestId('dob-preview').props.children).toBe('25 December 2026');
  expect(view.queryByLabelText('Day 26')).toBeNull();
  expect(view.queryByLabelText('Year 2027')).toBeNull();
});

test('cancelling keeps the earlier answer', () => {
  const view = render(<Harness initial="1991-03-17" />);
  fireEvent.press(view.getByTestId('date-of-birth'));
  fireEvent.press(view.getByLabelText('Year 1980'));
  fireEvent.press(view.getByText('Cancel'));
  expect(onChange).not.toHaveBeenCalled();
  expect(view.getByText('17 March 1991')).toBeTruthy();
});
