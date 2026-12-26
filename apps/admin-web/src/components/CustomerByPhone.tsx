import React, { useState } from 'react';

import { Button } from '../design-system/primitives';
import { InstitutionAdminApi } from '../services/institution-admin-api';

/**
 * Finds the one customer who owns a phone number. For staff who may ask to link a customer but may
 * not look through the customer list.
 */
export const CustomerByPhone: React.FC<{
  institutionId: string;
  value: string;
  onChange: (customerId: string) => void;
}> = ({ institutionId, value, onChange }) => {
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ id: string; label: string } | null>(null);
  const [problem, setProblem] = useState('');
  const find = async () => {
    setBusy(true);
    setProblem('');
    try {
      const [row] = await InstitutionAdminApi.enrolmentCustomer(institutionId, phone.trim());
      if (!row) setProblem('No customer has this phone number.');
      else {
        setFound({
          id: row.id,
          label: `${row.name ?? 'No name'} · phone ending ${row.phoneEnding}`,
        });
        onChange(row.id);
      }
    } catch (error) {
      setProblem((error as Error)?.message || 'The search did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  if (found && found.id === value)
    return (
      <div className="mn-inst__field">
        <span>Customer</span>
        <strong>{found.label}</strong>{' '}
        <Button
          size="sm"
          type="button"
          onClick={() => {
            setFound(null);
            onChange('');
          }}
        >
          Change
        </Button>
      </div>
    );
  return (
    <div className="mn-inst__field">
      <label htmlFor="customer-by-phone">Customer’s phone number</label>
      <input
        id="customer-by-phone"
        className="mn-input"
        type="tel"
        value={phone}
        placeholder="For example 0803 123 4567"
        onChange={(event) => setPhone(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void find();
          }
        }}
      />
      <Button size="sm" type="button" disabled={busy || !phone.trim()} onClick={() => void find()}>
        {busy ? 'Searching…' : 'Find customer'}
      </Button>
      {problem ? <p role="alert">{problem}</p> : null}
    </div>
  );
};
