import React from 'react';

/**
 * A plain box in place of the "search and choose" control, for tests that are about what a screen
 * does with the chosen record. The real control has its own test in record-picker.test.tsx.
 */
export const RecordPicker: React.FC<{
  kind: string;
  value: string;
  onChange: (id: string, option: null) => void;
  label?: string;
  disabled?: boolean;
  id?: string;
}> = ({ kind, value, onChange, label, disabled, id }) => (
  <input
    id={id}
    aria-label={label ?? kind}
    value={value}
    disabled={disabled}
    onChange={(event) => onChange(event.target.value, null)}
  />
);
