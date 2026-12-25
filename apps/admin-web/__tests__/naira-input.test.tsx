import { fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';

import { NairaInput, minorToNairaText, nairaTextToMinor } from '../src/components/NairaInput';

describe('naira amount box', () => {
  it('turns naira into kobo and back without losing a kobo', () => {
    expect(nairaTextToMinor('2,450,000')).toBe('245000000');
    expect(nairaTextToMinor('0.05')).toBe('5');
    expect(nairaTextToMinor('-50.5', true)).toBe('-5050');
    expect(minorToNairaText('245000000')).toBe('2450000');
    expect(minorToNairaText('-5050')).toBe('-50.50');
  });
  it('gives nothing for text it cannot read, so it can never be sent', () => {
    for (const bad of ['', 'abc', '1.234', '1e5', '-5', '--5'])
      expect(nairaTextToMinor(bad)).toBe('');
  });
  it('keeps what is being typed and follows a reset', () => {
    const Box = () => {
      const [minor, setMinor] = useState('');
      return (
        <>
          <NairaInput aria-label="Amount" minor={minor} onMinor={setMinor} />
          <output>{minor}</output>
          <button onClick={() => setMinor('')}>Clear</button>
        </>
      );
    };
    render(<Box />);
    const box = screen.getByLabelText('Amount') as HTMLInputElement;
    fireEvent.change(box, { target: { value: '12.' } });
    expect(box.value).toBe('12.');
    fireEvent.change(box, { target: { value: '12.50' } });
    expect(screen.getByRole('status').textContent).toBe('1250');
    fireEvent.click(screen.getByText('Clear'));
    expect(box.value).toBe('');
  });
});
