import React, { useCallback, useEffect, useState } from 'react';

import { Button, PageHeader } from '../../design-system/primitives';
import { ErrorState, LoadingState } from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { kobo, naira } from './pricing-wizard';

export interface SecuritySettings {
  appIdleMinutes: number;
  appSessionHours: number;
  staffIdleMinutes: number;
  firstDayCapEnabled: boolean;
  firstDayCapMinor: string;
  staffCodeBy: 'EMAIL' | 'SMS' | 'BOTH';
  version: number;
}
interface Form {
  appIdle: string;
  appHours: string;
  staffIdle: string;
  cap: boolean;
  capAmount: string;
  codeBy: SecuritySettings['staffCodeBy'];
  reason: string;
}

const LEAST_MOST = {
  appIdle: ['App: minutes without use', 1, 60],
  appHours: ['App: hours after signing in', 1, 24],
  staffIdle: ['Admin Web: minutes without use', 5, 60],
} as const;

/** The change to send, or the first thing that is wrong with what was typed. */
export function securityChange(
  form: Form,
  now: SecuritySettings,
): { body?: SecuritySettings & { reason: string }; problem: string } {
  const read = (key: keyof typeof LEAST_MOST) => {
    const [label, least, most] = LEAST_MOST[key];
    const value = /^\d{1,3}$/.test(form[key].trim()) ? Number(form[key]) : NaN;
    return value >= least && value <= most
      ? { value, problem: '' }
      : { value: 0, problem: `“${label}” must be a number from ${least} to ${most}.` };
  };
  const idle = read('appIdle');
  const hours = read('appHours');
  const staff = read('staffIdle');
  const amount = kobo(form.capAmount);
  const problem =
    idle.problem ||
    hours.problem ||
    staff.problem ||
    (amount === null || amount < 1n || amount > 2_000_000n
      ? 'The first-day amount must be ₦20,000 or less. That is the CBN maximum.'
      : '');
  if (problem) return { problem };
  const body = {
    appIdleMinutes: idle.value,
    appSessionHours: hours.value,
    staffIdleMinutes: staff.value,
    firstDayCapEnabled: form.cap,
    firstDayCapMinor: amount!.toString(),
    staffCodeBy: form.codeBy,
    version: now.version,
    reason: form.reason.trim(),
  };
  const same = (Object.keys(now) as Array<keyof SecuritySettings>).every(
    (key) => body[key] === now[key],
  );
  if (same) return { problem: 'Nothing has changed.' };
  if (!body.reason) return { problem: 'Say why, in a few words.' };
  return { body, problem: '' };
}

/** One page for when people are signed out, and the first-day limit for new accounts. */
export const SecuritySettingsScreen: React.FC = () => {
  const principal = useAuthStore((state) => state.principal);
  const canChange =
    principal?.roles.includes('SUPER_ADMIN') === true && principal.readOnlyPrincipal !== true;
  const [now, setNow] = useState<SecuritySettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [problem, setProblem] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const value = await ApiClient.get<SecuritySettings>('/internal/security-settings');
      setNow(value);
      setForm({
        appIdle: String(value.appIdleMinutes),
        appHours: String(value.appSessionHours),
        staffIdle: String(value.staffIdleMinutes),
        cap: value.firstDayCapEnabled,
        capAmount: naira(BigInt(value.firstDayCapMinor)).slice(1),
        codeBy: value.staffCodeBy ?? 'EMAIL',
        reason: '',
      });
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form || !now) return;
    const change = securityChange(form, now);
    if (!change.body) return setProblem(change.problem);
    setBusy(true);
    setProblem('');
    try {
      const receipt = await ApiClient.patch<{ status?: string }>(
        '/internal/security-settings',
        change.body,
      );
      if (receipt?.status !== 'REQUESTED') throw new Error();
      setSent(true);
    } catch (error) {
      setProblem(
        (error instanceof Error && error.message) ||
          'The connection was lost. Look in Approvals before you send it again.',
      );
    } finally {
      setBusy(false);
    }
  };
  const edit = (patch: Partial<Form>) => {
    setForm((before) => (before ? { ...before, ...patch } : before));
    setProblem('');
    setSent(false);
  };
  const number = (key: 'appIdle' | 'appHours' | 'staffIdle', label: string, unit: string) => (
    <label className="security-settings__line">
      <span>{label}</span>
      <span>
        <input
          inputMode="numeric"
          maxLength={3}
          value={form![key]}
          readOnly={!canChange}
          onChange={(event) => edit({ [key]: event.target.value })}
        />
        {unit}
      </span>
    </label>
  );

  return (
    <section className="security-settings" aria-label="Security settings">
      <PageHeader
        breadcrumb={['Staff', 'Security settings']}
        title="Security settings"
        description="How staff sign in and when people are signed out. A finance controller approves every change."
      />
      {failed ? (
        <ErrorState
          title="The settings could not be loaded."
          description="Try again."
          onRetry={() => void load()}
        />
      ) : !form ? (
        <LoadingState label="Loading settings…" rows={3} />
      ) : (
        <form noValidate onSubmit={(event) => void send(event)} aria-label="Security settings form">
          <fieldset disabled={busy}>
            <legend>Customer and agent apps</legend>
            {number('appIdle', 'Sign out when the app is not used for', 'minutes')}
            {number('appHours', 'Always sign out this long after signing in', 'hours')}
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Admin Web</legend>
            {number('staffIdle', 'Sign staff out when they do nothing for', 'minutes')}
            <label className="security-settings__line">
              <span>Send staff their sign-in code by</span>
              <span>
                <select
                  value={form.codeBy}
                  disabled={!canChange}
                  onChange={(event) => edit({ codeBy: event.target.value as Form['codeBy'] })}
                >
                  <option value="EMAIL">Email</option>
                  <option value="SMS">SMS</option>
                  <option value="BOTH">Email and SMS</option>
                </select>
              </span>
            </label>
            <p>
              Staff type this code after their password. SMS costs money and needs a phone on My
              login.
            </p>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>New accounts, first 24 hours</legend>
            <label className="security-settings__tick">
              <input
                type="checkbox"
                checked={form.cap}
                disabled={!canChange}
                onChange={(event) => edit({ cap: event.target.checked })}
              />
              Limit how much a new customer can send
            </label>
            <label className="security-settings__line">
              <span>The most they can send in total (₦)</span>
              <span>
                <input
                  inputMode="decimal"
                  value={form.capAmount}
                  readOnly={!canChange}
                  onChange={(event) => edit({ capAmount: event.target.value })}
                />
              </span>
            </label>
            <p>
              CBN’s maximum is ₦20,000. {now?.firstDayCapEnabled ? 'It is on.' : 'It is off now.'}
            </p>
          </fieldset>
          {canChange ? (
            <>
              <label className="security-settings__why">
                Why are you making this change?
                <input
                  value={form.reason}
                  maxLength={500}
                  placeholder="For example, before we open to the public"
                  onChange={(event) => edit({ reason: event.target.value })}
                />
              </label>
              {problem ? (
                <p className="cm-error" role="alert">
                  {problem}
                </p>
              ) : null}
              {sent ? (
                <p role="status">
                  Sent for approval. A finance controller has to approve it in Approvals. Nothing
                  changes until then.
                </p>
              ) : (
                <Button type="submit" variant="primary" disabled={busy}>
                  {busy ? 'Sending…' : 'Send for approval'}
                </Button>
              )}
            </>
          ) : (
            <p className="mn-hint-box" role="note">
              Only the owner can ask for a change here.
            </p>
          )}
        </form>
      )}
    </section>
  );
};
