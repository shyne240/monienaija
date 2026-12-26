import React, { useRef, useState } from 'react';

import { Button, Field } from '../design-system/primitives';
import { ApiClient } from '../services/api-client';

/** Lets the owner move a staff login to another email or phone. Roles and history stay the same. */
export const ChangeStaffLogin: React.FC<{
  principalId: string;
  email: string;
  onChanged: () => void;
}> = ({ principalId, email: now, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const working = useRef(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (working.current) return;
    if (!email.trim() && !phone.trim()) return setProblem('Type the new email or phone.');
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return setProblem('Enter a full email address, like ada@monienaija.com.');
    working.current = true;
    setBusy(true);
    setProblem('');
    try {
      await ApiClient.patch('/internal/a2/workforce/staff-logins', {
        principalId,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      setSaved(
        email.trim()
          ? `Saved. They now sign in with ${email.trim()}. Their password is the same.`
          : 'Saved. Their phone is changed.',
      );
      setOpen(false);
      setEmail('');
      setPhone('');
      onChanged();
    } catch (error) {
      setProblem(
        (error as { message?: string })?.message ||
          'We could not confirm it was saved. Refresh the page and check.',
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  if (!open)
    return (
      <>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setSaved('');
            setOpen(true);
          }}
        >
          Change their email or phone
        </Button>
        {saved ? <p role="status">{saved}</p> : null}
      </>
    );
  return (
    <form
      className="a4-ops__filters"
      aria-label="Change their email or phone"
      noValidate
      onSubmit={(event) => void save(event)}
    >
      <Field
        label="New email"
        htmlFor="cl-email"
        hint={`Now ${now}. Their password stays the same.`}
      >
        <input
          id="cl-email"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Field label="New phone" htmlFor="cl-phone" hint="Needed only for codes by SMS.">
        <input
          id="cl-phone"
          type="tel"
          autoComplete="off"
          placeholder="0803 123 4567"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
      </Field>
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {problem ? <p role="alert">{problem}</p> : null}
    </form>
  );
};
