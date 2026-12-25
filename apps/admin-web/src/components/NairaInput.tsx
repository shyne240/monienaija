import React, { useEffect, useState } from 'react';
import { nairaInputToMinor } from '../utils/operator-display';

/** Kobo as the naira a person would type: "1234567" becomes "12345.67". */
export function minorToNairaText(minor: string): string {
  if (!/^-?\d+$/.test(minor)) return minor;
  const sign = minor.startsWith('-') ? '-' : '';
  const digits = minor.replace('-', '').padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`.replace(/\.00$/, '');
}

/** Naira as typed, in kobo. Anything unreadable gives an empty string, so it can never be sent. */
export function nairaTextToMinor(text: string, allowNegative = false): string {
  const typed = text.trim();
  const negative = allowNegative && typed.startsWith('-');
  const parsed = nairaInputToMinor(negative ? typed.slice(1) : typed);
  if ('error' in parsed) return '';
  return negative && parsed.minorUnits !== '0' ? `-${parsed.minorUnits}` : parsed.minorUnits;
}

/** An amount box where staff type naira and the page keeps kobo. */
export const NairaInput: React.FC<
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
    minor: string;
    onMinor: (minor: string) => void;
    allowNegative?: boolean;
  }
> = ({ minor, onMinor, allowNegative = false, ...rest }) => {
  const [text, setText] = useState(() => minorToNairaText(minor));
  useEffect(() => {
    // Follow changes made elsewhere (a reset, or a record that has just loaded), not our own typing.
    setText((current) =>
      nairaTextToMinor(current, allowNegative) === minor ? current : minorToNairaText(minor),
    );
  }, [minor, allowNegative]);
  return (
    <input
      {...rest}
      inputMode="decimal"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onMinor(nairaTextToMinor(event.target.value, allowNegative));
      }}
    />
  );
};
