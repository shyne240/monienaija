import React, { useRef, useState } from 'react';

import { Button, Field } from '../design-system/primitives';
import { ApiClient } from '../services/api-client';

interface NewLogin {
  principalId: string;
  email: string;
  temporaryPassword: string;
}

/**
 * Makes a login for a new member of staff. The login can do nothing until it is given a role, which
 * keeps its own rules and approvals. The temporary password is shown here once and never kept.
 */
export const AddStaffMember: React.FC<{
  onAdded: () => void;
  onGiveRole?: (principalId: string) => void;
}> = ({ onAdded, onGiveRole }) => {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState('');
  const [made, setMade] = useState<NewLogin | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setProblem('Enter a full email address, like ada@monienaija.com.');
      return;
    }
    busy.current = true;
    setSaving(true);
    setProblem('');
    try {
      const login = await ApiClient.post<NewLogin>('/internal/a2/workforce/staff-logins', {
        email: email.trim(),
      });
      if (!login?.principalId || !login.temporaryPassword) throw new Error('incomplete answer');
      setMade(login);
      setCopied(false);
      setEmail('');
      onAdded();
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setProblem(
        status === 409
          ? 'This email already has a login. Look for it in the list below.'
          : status === 404
            ? 'Staff logins cannot be added here. They come from your company sign-in.'
            : status === 403
              ? 'Your role cannot add staff.'
              : status === 400
                ? 'Enter a full email address, like ada@monienaija.com.'
                : status === 429
                  ? 'Too many tries. Wait a few minutes, then try again.'
                  : 'The connection was lost. Send the same email again to get a new temporary password.',
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.temporaryPassword);
      setCopied(true);
    } catch {
      // The password stays on screen, so it can still be written down.
    }
  };

  if (made)
    return (
      <section className="a4-ops__detail a4-ops__new-staff" aria-label="New staff login">
        <h3>{made.email} now has a login</h3>
        <p>
          Give them this temporary password. It is shown only once. They choose their own when they
          first sign in.
        </p>
        <p className="a4-ops__temporary">
          <code aria-label="Temporary password">{made.temporaryPassword}</code>{' '}
          <Button type="button" variant="secondary" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </p>
        <p>They cannot do anything until you give them a role.</p>
        <div className="a4-ops__pagination-actions">
          {onGiveRole ? (
            <Button type="button" variant="primary" onClick={() => onGiveRole(made.principalId)}>
              Give them a role
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setMade(null);
              setOpen(false);
            }}
          >
            Done
          </Button>
        </div>
      </section>
    );

  if (!open)
    return (
      <div className="a4-ops__pagination-actions">
        <Button type="button" variant="primary" onClick={() => setOpen(true)}>
          Add a staff member
        </Button>
      </div>
    );

  return (
    <form className="a4-ops__filters" aria-label="Add a staff member" noValidate onSubmit={add}>
      <Field label="Their email" htmlFor="new-staff-email" hint="They sign in with this.">
        <input
          id="new-staff-email"
          type="email"
          autoComplete="off"
          maxLength={255}
          value={email}
          placeholder="e.g. ada@monienaija.com"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'new-staff-problem' : undefined}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Button type="submit" variant="primary" disabled={saving}>
        {saving ? 'Adding…' : 'Add'}
      </Button>
      <Button
        type="button"
        variant="secondary"
        disabled={saving}
        onClick={() => {
          setOpen(false);
          setProblem('');
        }}
      >
        Cancel
      </Button>
      {problem ? (
        <p id="new-staff-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
};
