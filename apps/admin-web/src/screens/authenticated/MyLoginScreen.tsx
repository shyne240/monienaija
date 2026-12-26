import './customer-messages.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Field, PageHeader } from '../../design-system/primitives';
import { ErrorState, LoadingState } from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';

interface Login {
  email: string;
  phone: string | null;
  codeBy: 'EMAIL' | 'SMS' | 'BOTH';
}
const URL = '/internal/a2/workforce/staff-logins/me';
const WAY = { EMAIL: 'by email', SMS: 'by SMS', BOTH: 'by email and SMS' };
/** Addresses that exist only on test copies: nothing can be sent to them. */
export const isTestAddress = (email: string) =>
  /(?:\.|@)(?:local|localhost|test|invalid|example)$/i.test(email);

/** The signed-in person's own email, phone and password. */
export const MyLoginScreen: React.FC = () => {
  const [login, setLogin] = useState<Login | null>(null);
  const [managed, setManaged] = useState(false);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [again, setAgain] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const { login: mine } = await ApiClient.get<{ login: Login | null }>(URL);
      setManaged(!mine);
      setLogin(mine);
      setEmail(mine?.email ?? '');
      setPhone(mine?.phone ?? '');
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!login || working.current) return;
    const change = {
      ...(email.trim().toLowerCase() !== login.email ? { email: email.trim() } : {}),
      ...(phone.trim() !== (login.phone ?? '') ? { phone: phone.trim() || null } : {}),
      ...(newPassword ? { newPassword } : {}),
    };
    const wrong = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? 'Enter a full email address, like ada@monienaija.com.'
      : newPassword && newPassword.length < 8
        ? 'Your new password needs at least 8 characters.'
        : newPassword !== again
          ? 'The two new passwords are not the same.'
          : !Object.keys(change).length
            ? 'Nothing has changed.'
            : !password
              ? 'Type your password now.'
              : '';
    setSaved('');
    setProblem(wrong);
    if (wrong) return;
    working.current = true;
    setBusy(true);
    try {
      await ApiClient.patch(URL, { password, ...change });
      setPassword('');
      setNewPassword('');
      setAgain('');
      setSaved(
        'email' in change
          ? `Saved. From now on you sign in with ${email.trim().toLowerCase()}.`
          : 'Saved.',
      );
      await load();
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

  return (
    <div className="mn-operational customer-messages">
      <PageHeader
        breadcrumb={['My login']}
        title="My login"
        description="The email, phone and password you sign in with."
      />
      {failed ? (
        <ErrorState
          title="Your login could not be loaded"
          description="Try again."
          onRetry={() => void load()}
        />
      ) : managed ? (
        <p className="customer-messages__none">
          Your company sign-in looks after your login, so it cannot be changed here.
        </p>
      ) : !login ? (
        <LoadingState label="Loading your login…" />
      ) : (
        <form className="customer-messages__card" aria-label="My login" noValidate onSubmit={save}>
          {isTestAddress(login.email) ? (
            <p className="customer-messages__problem">
              {login.email} is not a real address, so no sign-in code can be sent to it. Change it
              to your own email.
            </p>
          ) : (
            <p>
              When you sign in, we send you a code {WAY[login.codeBy]}. The owner chooses how under
              Security settings.
            </p>
          )}
          <Field label="Email" htmlFor="ml-email">
            <input
              id="ml-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field label="Phone (optional)" htmlFor="ml-phone" hint="Needed only for codes by SMS.">
            <input
              id="ml-phone"
              type="tel"
              autoComplete="tel"
              placeholder="0803 123 4567"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <div className="customer-messages__times">
            <Field label="New password (optional)" htmlFor="ml-new" hint="At least 8 characters.">
              <input
                id="ml-new"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </Field>
            <Field label="New password again" htmlFor="ml-again">
              <input
                id="ml-again"
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(event) => setAgain(event.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Your password now"
            htmlFor="ml-password"
            hint="So that nobody else can change your login."
          >
            <input
              id="ml-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          {problem ? (
            <p className="customer-messages__problem" role="alert">
              {problem}
            </p>
          ) : null}
          {saved ? (
            <p className="customer-messages__done" role="status">
              {saved}
            </p>
          ) : null}
          <div className="customer-messages__actions">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};
