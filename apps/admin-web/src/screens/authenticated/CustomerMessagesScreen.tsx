import './customer-messages.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { PersonName } from '../../components/PersonName';
import { RecordPicker } from '../../components/RecordPicker';
import { Button, Field, PageHeader, StatusBadge } from '../../design-system/primitives';
import { ErrorState, LoadingState } from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { lagosDateTime } from '../../utils/display-time';

type Audience = 'ALL' | 'KYC_LEVEL' | 'CUSTOMER_CLASS' | 'CUSTOMER';
type Status = 'WAITING' | 'SENT' | 'SCHEDULED' | 'ENDED' | 'REFUSED' | 'STOPPED' | 'APPROVED';
interface Message {
  id: string;
  kind: 'MESSAGE' | 'WORDING';
  title: string;
  body: string;
  audienceName: string;
  example: string | null;
  people: number | null;
  sendAt: string | null;
  endsAt: string | null;
  sentAt: string | null;
  status: Status;
  createdBy: string;
  createdAt: string;
  decidedBy: string | null;
  refusedBecause: string | null;
}
interface Choice {
  value: string;
  name: string;
  people: number;
}
interface Choices {
  everyone: number;
  levels: Choice[];
  classes: Choice[];
}
interface Saved {
  id: string;
  name: string;
  title: string;
  body: string;
}
interface Wording {
  eventKey: string;
  name: string;
  title: string;
  body: string;
  blanks: string[];
  standard: { title: string; body: string };
  waiting: boolean;
  example: string;
}
interface Draft {
  title: string;
  body: string;
  audience: Audience;
  audienceValue: string;
  sendAt: string;
  endsAt: string;
}
type Tab = 'write' | 'waiting' | 'sent' | 'saved' | 'automatic';

const BASE = '/internal/customer-messages';
const WRITE = 'notification.message_customers';
const APPROVE = 'notification.approve_messages';
const EMPTY: Draft = {
  title: '',
  body: '',
  audience: 'ALL',
  audienceValue: '',
  sendAt: '',
  endsAt: '',
};
const STATUS: Record<Status, [string, 'success' | 'warning' | 'neutral' | 'danger']> = {
  WAITING: ['Waiting for approval', 'warning'],
  SENT: ['Showing in the app', 'success'],
  SCHEDULED: ['Will be sent later', 'warning'],
  ENDED: ['Finished', 'neutral'],
  REFUSED: ['Refused', 'danger'],
  STOPPED: ['Stopped', 'danger'],
  APPROVED: ['In use', 'success'],
};

const people = (count: number | null) =>
  count === null ? '' : count === 1 ? '1 customer' : `${count.toLocaleString('en-NG')} customers`;
/** The time boxes are read as Lagos time, whatever the computer is set to. */
const lagosInstant = (value: string) =>
  value ? new Date(`${value}:00+01:00`).toISOString() : undefined;
const reason = (error: unknown, fallback: string) => {
  const said = (error as { message?: string })?.message;
  return said && !/^(Request failed|Failed to fetch|Authorization denied)/i.test(said)
    ? said
    : fallback;
};

/** How the message looks on the customer's Notifications page. */
const PhonePreview: React.FC<{ title: string; body: string }> = ({ title, body }) => (
  <aside className="customer-messages__phone" aria-label="How customers see it">
    <p>How customers see it</p>
    <div>
      <strong>{title.trim() || 'Your title'}</strong>
      <span>{body.trim() || 'Your message will show here.'}</span>
      <small>Now</small>
    </div>
  </aside>
);

export const CustomerMessagesScreen: React.FC = () => {
  const { principal } = useAuthStore();
  const holds = (code: string) => Boolean(principal?.scopes.includes(code));
  const canWrite = holds(WRITE) && !principal?.readOnlyPrincipal;
  const canApprove = holds(APPROVE) && !principal?.readOnlyPrincipal;
  const [tab, setTab] = useState<Tab>(canWrite ? 'write' : 'waiting');
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [checking, setChecking] = useState(false);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [waiting, setWaiting] = useState<Message[] | null>(null);
  const [saved, setSaved] = useState<Saved[] | null>(null);
  const [wordings, setWordings] = useState<Wording[] | null>(null);
  const [problem, setProblem] = useState('');
  const [loadProblem, setLoadProblem] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = useCallback(async (sentPage = 1) => {
    setLoadProblem('');
    try {
      const [who, asked, all, words, automatic] = await Promise.all([
        ApiClient.get<Choices>(`${BASE}/choices`),
        ApiClient.get<{ items: Message[] }>(`${BASE}?status=WAITING`),
        ApiClient.get<{ items: Message[]; hasMore: boolean }>(`${BASE}?page=${sentPage}`),
        ApiClient.get<{ items: Saved[] }>(`${BASE}/templates`),
        ApiClient.get<{ items: Wording[] }>(`${BASE}/wordings`),
      ]);
      if (!live.current) return;
      setChoices(who);
      setWaiting(asked.items);
      setMessages(all.items);
      setHasMore(all.hasMore);
      setPage(sentPage);
      setSaved(words.items);
      setWordings(automatic.items);
    } catch (error) {
      if (live.current) setLoadProblem(reason(error, 'Check the connection, then try again.'));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (next: Tab) => {
    setTab(next);
    setProblem('');
    setDone('');
  };

  /** One change at a time; the lists are read again afterwards so they show what was saved. */
  const run = async (task: () => Promise<string>, fallback: string): Promise<boolean> => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setProblem('');
    setDone('');
    try {
      const said = await task();
      if (!live.current) return true;
      setDone(said);
      await load();
      return true;
    } catch (error) {
      if (live.current) setProblem(reason(error, fallback));
      return false;
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };

  const reach =
    draft.audience === 'ALL'
      ? (choices?.everyone ?? null)
      : draft.audience === 'CUSTOMER'
        ? 1
        : ((draft.audience === 'KYC_LEVEL' ? choices?.levels : choices?.classes)?.find(
            (item) => item.value === draft.audienceValue,
          )?.people ?? null);
  const reachName =
    draft.audience === 'ALL'
      ? 'everyone'
      : draft.audience === 'CUSTOMER'
        ? 'this customer'
        : ((draft.audience === 'KYC_LEVEL' ? choices?.levels : choices?.classes)?.find(
            (item) => item.value === draft.audienceValue,
          )?.name ?? 'this group');

  const check = (event: React.FormEvent) => {
    event.preventDefault();
    setDone('');
    const now = Date.now();
    const start = draft.sendAt ? new Date(lagosInstant(draft.sendAt)!).getTime() : now;
    const wrong =
      draft.title.trim().length < 3
        ? 'Write a title.'
        : draft.body.trim().length < 3
          ? 'Write the message.'
          : draft.audience !== 'ALL' && !draft.audienceValue
            ? 'Choose who gets it.'
            : reach === 0
              ? 'No customer is in this group today.'
              : draft.sendAt && start <= now
                ? 'The time to send must be later than now.'
                : draft.endsAt && new Date(lagosInstant(draft.endsAt)!).getTime() <= start
                  ? 'The time to stop showing it must be after it is sent.'
                  : '';
    setProblem(wrong);
    if (!wrong) setChecking(true);
  };

  const send = async () => {
    const one = draft.audience === 'CUSTOMER';
    const worked = await run(async () => {
      await ApiClient.post(BASE, {
        title: draft.title.trim(),
        body: draft.body.trim(),
        audience: draft.audience,
        ...(draft.audience === 'ALL' ? {} : { audienceValue: draft.audienceValue }),
        ...(draft.sendAt ? { sendAt: lagosInstant(draft.sendAt) } : {}),
        ...(draft.endsAt ? { endsAt: lagosInstant(draft.endsAt) } : {}),
      });
      return one
        ? draft.sendAt
          ? 'Saved. It will show in the app at the time you chose.'
          : 'Sent. It is on their Notifications page now.'
        : 'Sent for approval. Another person must approve it before customers see it.';
    }, 'We could not confirm it was sent. Look under Sent before you try again.');
    if (worked && live.current) {
      setDraft(EMPTY);
      setChecking(false);
    }
  };

  const tabs: Array<[Tab, string]> = [
    ...(canWrite ? ([['write', 'Write a message']] as Array<[Tab, string]>) : []),
    ['waiting', waiting?.length ? `Waiting (${waiting.length})` : 'Waiting'],
    ['sent', 'All messages'],
    ['saved', 'Saved wordings'],
    ['automatic', 'Automatic messages'],
  ];

  return (
    <div className="mn-operational customer-messages">
      <PageHeader
        breadcrumb={['Settings', 'Message customers']}
        title="Message customers"
        description="Write a message and choose who gets it. It shows on the Notifications page in the app."
      />
      <div className="customer-messages__tabs" role="tablist" aria-label="Parts of this page">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`customer-messages-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="customer-messages-panel"
            onClick={() => open(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {done ? (
        <p className="customer-messages__done" role="status">
          {done}
        </p>
      ) : null}
      {problem ? (
        <p className="customer-messages__problem" role="alert">
          {problem}
        </p>
      ) : null}
      <div
        id="customer-messages-panel"
        role="tabpanel"
        aria-labelledby={`customer-messages-tab-${tab}`}
      >
        {loadProblem ? (
          <ErrorState
            title="The messages could not be loaded"
            description={loadProblem}
            onRetry={() => void load()}
          />
        ) : !choices || !messages || !waiting || !saved || !wordings ? (
          <LoadingState label="Loading messages…" />
        ) : tab === 'write' ? (
          checking ? (
            <div role="group" className="customer-messages__write" aria-label="Check your message">
              <div className="customer-messages__card">
                <h2>
                  Send to {reachName}
                  {draft.audience === 'CUSTOMER' ? '' : `: ${people(reach)}`}?
                </h2>
                <dl>
                  <div>
                    <dt>When</dt>
                    <dd>
                      {draft.sendAt
                        ? lagosDateTime(lagosInstant(draft.sendAt))
                        : draft.audience === 'CUSTOMER'
                          ? 'Now'
                          : 'As soon as it is approved'}
                    </dd>
                  </div>
                  <div>
                    <dt>Shows until</dt>
                    <dd>
                      {draft.endsAt ? lagosDateTime(lagosInstant(draft.endsAt)) : 'Always there'}
                    </dd>
                  </div>
                </dl>
                <p>
                  {draft.audience === 'CUSTOMER'
                    ? 'They will see it as soon as they open the app.'
                    : 'Another person must approve it first.'}
                </p>
                <div className="customer-messages__actions">
                  <Button variant="primary" disabled={busy} onClick={() => void send()}>
                    {busy
                      ? 'Sending…'
                      : draft.audience === 'CUSTOMER'
                        ? 'Send now'
                        : 'Send for approval'}
                  </Button>
                  <Button disabled={busy} onClick={() => setChecking(false)}>
                    Back to edit
                  </Button>
                </div>
              </div>
              <PhonePreview title={draft.title} body={draft.body} />
            </div>
          ) : (
            <div className="customer-messages__write">
              <form
                className="customer-messages__card"
                aria-label="Write a message"
                onSubmit={check}
              >
                {saved.length ? (
                  <Field label="Start from a saved wording (optional)" htmlFor="cm-saved">
                    <select
                      id="cm-saved"
                      value=""
                      onChange={(event) => {
                        const pick = saved.find((item) => item.id === event.target.value);
                        if (pick) setDraft({ ...draft, title: pick.title, body: pick.body });
                      }}
                    >
                      <option value="">Choose…</option>
                      {saved.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                <Field
                  label="Title"
                  htmlFor="cm-title"
                  hint={`${draft.title.length} of 60 letters`}
                >
                  <input
                    id="cm-title"
                    maxLength={60}
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                </Field>
                <Field
                  label="Message"
                  htmlFor="cm-body"
                  hint={`${draft.body.length} of 500 letters`}
                >
                  <textarea
                    id="cm-body"
                    rows={5}
                    maxLength={500}
                    value={draft.body}
                    onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                  />
                </Field>
                <Field label="Who gets it" htmlFor="cm-audience">
                  <select
                    id="cm-audience"
                    value={draft.audience}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        audience: event.target.value as Audience,
                        audienceValue: '',
                      })
                    }
                  >
                    <option value="ALL">Everyone ({people(choices.everyone)})</option>
                    <option value="KYC_LEVEL">One KYC level</option>
                    <option value="CUSTOMER_CLASS">One class of service</option>
                    <option value="CUSTOMER">One customer</option>
                  </select>
                </Field>
                {draft.audience === 'CUSTOMER' ? (
                  <RecordPicker
                    kind="customer"
                    value={draft.audienceValue}
                    onChange={(id) => setDraft({ ...draft, audienceValue: id })}
                  />
                ) : draft.audience !== 'ALL' ? (
                  <Field
                    label={draft.audience === 'KYC_LEVEL' ? 'KYC level' : 'Class of service'}
                    htmlFor="cm-group"
                  >
                    <select
                      id="cm-group"
                      value={draft.audienceValue}
                      onChange={(event) =>
                        setDraft({ ...draft, audienceValue: event.target.value })
                      }
                    >
                      <option value="">Choose…</option>
                      {(draft.audience === 'KYC_LEVEL' ? choices.levels : choices.classes).map(
                        (item) => (
                          <option key={item.value} value={item.value}>
                            {item.name} ({people(item.people)})
                          </option>
                        ),
                      )}
                    </select>
                  </Field>
                ) : null}
                <div className="customer-messages__times">
                  <Field
                    label="Send later (optional)"
                    htmlFor="cm-send"
                    hint="Lagos time. Leave empty to send at once."
                  >
                    <input
                      id="cm-send"
                      type="datetime-local"
                      value={draft.sendAt}
                      onChange={(event) => setDraft({ ...draft, sendAt: event.target.value })}
                    />
                  </Field>
                  <Field
                    label="Stop showing it (optional)"
                    htmlFor="cm-end"
                    hint="For news that goes out of date."
                  >
                    <input
                      id="cm-end"
                      type="datetime-local"
                      value={draft.endsAt}
                      onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="customer-messages__actions">
                  <Button type="submit" variant="primary">
                    Check it
                  </Button>
                </div>
              </form>
              <PhonePreview title={draft.title} body={draft.body} />
            </div>
          )
        ) : tab === 'waiting' ? (
          waiting.length ? (
            <ul className="customer-messages__list">
              {waiting.map((item) => (
                <WaitingMessage
                  key={item.id}
                  item={item}
                  mine={item.createdBy === principal?.principalId}
                  canApprove={canApprove}
                  busy={busy}
                  onApprove={() =>
                    void run(async () => {
                      const result = await ApiClient.post<Message>(
                        `${BASE}/${encodeURIComponent(item.id)}/approve`,
                        {},
                      );
                      return item.kind === 'WORDING'
                        ? 'Approved. The new wording is in use now.'
                        : result?.status === 'SCHEDULED'
                          ? `Approved. It will be sent ${lagosDateTime(result.sentAt)}.`
                          : 'Approved. Customers can see it now.';
                    }, 'We could not confirm the approval. Refresh the page and check.')
                  }
                  onRefuse={(why) =>
                    void run(async () => {
                      await ApiClient.post(`${BASE}/${encodeURIComponent(item.id)}/refuse`, {
                        reason: why,
                      });
                      return 'Refused. Nothing was sent.';
                    }, 'We could not confirm it. Refresh the page and check.')
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="customer-messages__none">Nothing is waiting for approval.</p>
          )
        ) : tab === 'sent' ? (
          <>
            {messages.length ? (
              <ul className="customer-messages__list">
                {messages.map((item) => (
                  <li key={item.id}>
                    <div>
                      <StatusBadge tone={STATUS[item.status][1]}>
                        {STATUS[item.status][0]}
                      </StatusBadge>
                      <h3>{item.title}</h3>
                      <p>{item.example ?? item.body}</p>
                      <small>
                        {item.kind === 'WORDING' ? 'New wording for: ' : 'To: '}
                        {item.audienceName}
                        {item.people !== null && item.audienceName !== 'One customer'
                          ? ` · ${people(item.people)}`
                          : ''}
                        {item.sentAt && ['SENT', 'ENDED'].includes(item.status)
                          ? ` · Sent ${lagosDateTime(item.sentAt)}`
                          : item.status === 'SCHEDULED'
                            ? ` · Goes out ${lagosDateTime(item.sentAt)}`
                            : ` · Written ${lagosDateTime(item.createdAt)}`}{' '}
                        · By <PersonName id={item.createdBy} />
                        {item.decidedBy ? (
                          <>
                            {' '}
                            · {item.status === 'REFUSED' ? 'Refused' : 'Approved'} by{' '}
                            <PersonName id={item.decidedBy} />
                          </>
                        ) : null}
                      </small>
                      {item.refusedBecause ? <small>Why: {item.refusedBecause}</small> : null}
                    </div>
                    {item.kind === 'MESSAGE' &&
                    ['SENT', 'SCHEDULED', 'WAITING'].includes(item.status) &&
                    (canWrite || canApprove) ? (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        aria-label={`Stop “${item.title}”`}
                        onClick={() => {
                          if (
                            window.confirm(`Stop “${item.title}”? Customers will no longer see it.`)
                          )
                            void run(async () => {
                              await ApiClient.post(
                                `${BASE}/${encodeURIComponent(item.id)}/stop`,
                                {},
                              );
                              return 'Stopped. Customers no longer see it.';
                            }, 'We could not confirm it stopped. Refresh the page and check.');
                        }}
                      >
                        Stop
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="customer-messages__none">No messages yet.</p>
            )}
            {page > 1 || hasMore ? (
              <div className="customer-messages__actions">
                <Button disabled={busy || page <= 1} onClick={() => void load(page - 1)}>
                  Newer
                </Button>
                <span>Page {page}</span>
                <Button disabled={busy || !hasMore} onClick={() => void load(page + 1)}>
                  Older
                </Button>
              </div>
            ) : null}
          </>
        ) : tab === 'saved' ? (
          <SavedWordings
            saved={saved}
            canWrite={canWrite}
            busy={busy}
            onUse={(item) => {
              setDraft({ ...draft, title: item.title, body: item.body });
              setChecking(false);
              open('write');
            }}
            onSave={(item) =>
              run(async () => {
                const body = { name: item.name, title: item.title, body: item.body };
                await (item.id
                  ? ApiClient.put(`${BASE}/templates/${encodeURIComponent(item.id)}`, body)
                  : ApiClient.post(`${BASE}/templates`, body));
                return 'Saved.';
              }, 'We could not confirm it was saved. Refresh the page and check.')
            }
            onRemove={(item) =>
              void run(async () => {
                await ApiClient.delete(`${BASE}/templates/${encodeURIComponent(item.id)}`);
                return 'Removed.';
              }, 'We could not confirm it was removed. Refresh the page and check.')
            }
          />
        ) : (
          <AutomaticMessages
            wordings={wordings}
            canWrite={canWrite}
            busy={busy}
            onAsk={(eventKey, title, body) =>
              run(async () => {
                await ApiClient.post(`${BASE}/wordings`, { eventKey, title, body });
                return 'Sent for approval. The old wording stays until another person approves.';
              }, 'We could not confirm it was sent. Look under Waiting before you try again.')
            }
          />
        )}
      </div>
    </div>
  );
};

const WaitingMessage: React.FC<{
  item: Message;
  mine: boolean;
  canApprove: boolean;
  busy: boolean;
  onApprove: () => void;
  onRefuse: (why: string) => void;
}> = ({ item, mine, canApprove, busy, onApprove, onRefuse }) => {
  const [refusing, setRefusing] = useState(false);
  const [why, setWhy] = useState('');
  return (
    <li>
      <div>
        <h3>{item.title}</h3>
        <p>{item.example ?? item.body}</p>
        <small>
          {item.kind === 'WORDING' ? 'New wording for: ' : 'To: '}
          {item.audienceName}
          {item.people !== null ? ` · ${people(item.people)}` : ''}
          {item.kind === 'MESSAGE'
            ? item.sendAt
              ? ` · Goes out ${lagosDateTime(item.sendAt)}`
              : ' · Goes out when approved'
            : ''}
          {item.endsAt ? ` · Shows until ${lagosDateTime(item.endsAt)}` : ''} · Asked by{' '}
          <PersonName id={item.createdBy} />, {lagosDateTime(item.createdAt)}
        </small>
      </div>
      {mine ? (
        <small>You wrote this one, so another person must approve it.</small>
      ) : !canApprove ? (
        <small>Your role cannot approve messages.</small>
      ) : refusing ? (
        <form
          className="customer-messages__why"
          onSubmit={(event) => {
            event.preventDefault();
            if (why.trim().length >= 3) onRefuse(why.trim());
          }}
        >
          <Field label="Why you refuse" htmlFor={`why-${item.id}`}>
            <input
              id={`why-${item.id}`}
              value={why}
              maxLength={500}
              onChange={(event) => setWhy(event.target.value)}
            />
          </Field>
          <Button type="submit" variant="danger" disabled={busy || why.trim().length < 3}>
            Refuse
          </Button>
          <Button disabled={busy} onClick={() => setRefusing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="customer-messages__actions">
          <Button variant="primary" disabled={busy} onClick={onApprove}>
            Approve
          </Button>
          <Button disabled={busy} onClick={() => setRefusing(true)}>
            Refuse
          </Button>
        </div>
      )}
    </li>
  );
};

const SavedWordings: React.FC<{
  saved: Saved[];
  canWrite: boolean;
  busy: boolean;
  onUse: (item: Saved) => void;
  onSave: (item: Saved) => Promise<boolean>;
  onRemove: (item: Saved) => void;
}> = ({ saved, canWrite, busy, onUse, onSave, onRemove }) => {
  const [editing, setEditing] = useState<Saved | null>(null);
  if (editing)
    return (
      <div className="customer-messages__write">
        <form
          className="customer-messages__card"
          aria-label="Saved wording"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave(editing).then((worked) => {
              if (worked) setEditing(null);
            });
          }}
        >
          <Field label="Name" htmlFor="cw-name" hint="Only staff see this.">
            <input
              id="cw-name"
              maxLength={60}
              value={editing.name}
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
          </Field>
          <Field label="Title" htmlFor="cw-title">
            <input
              id="cw-title"
              maxLength={60}
              value={editing.title}
              onChange={(event) => setEditing({ ...editing, title: event.target.value })}
            />
          </Field>
          <Field label="Message" htmlFor="cw-body">
            <textarea
              id="cw-body"
              rows={5}
              maxLength={500}
              value={editing.body}
              onChange={(event) => setEditing({ ...editing, body: event.target.value })}
            />
          </Field>
          <div className="customer-messages__actions">
            <Button
              type="submit"
              variant="primary"
              disabled={
                busy ||
                editing.name.trim().length < 2 ||
                editing.title.trim().length < 3 ||
                editing.body.trim().length < 3
              }
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
            <Button disabled={busy} onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
        <PhonePreview title={editing.title} body={editing.body} />
      </div>
    );
  return (
    <>
      {canWrite ? (
        <div className="customer-messages__actions">
          <Button
            variant="primary"
            onClick={() => setEditing({ id: '', name: '', title: '', body: '' })}
          >
            Save a new wording
          </Button>
        </div>
      ) : null}
      {saved.length ? (
        <ul className="customer-messages__list">
          {saved.map((item) => (
            <li key={item.id}>
              <div>
                <h3>{item.name}</h3>
                <p>
                  <strong>{item.title}</strong> {item.body}
                </p>
              </div>
              {canWrite ? (
                <div className="customer-messages__actions">
                  <Button size="sm" variant="primary" onClick={() => onUse(item)}>
                    Use it
                  </Button>
                  <Button size="sm" onClick={() => setEditing(item)}>
                    Change
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove “${item.name}”?`)) onRemove(item);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="customer-messages__none">
          No saved wordings yet. Save the ones you use often, so you do not type them again.
        </p>
      )}
    </>
  );
};

const AutomaticMessages: React.FC<{
  wordings: Wording[];
  canWrite: boolean;
  busy: boolean;
  onAsk: (eventKey: string, title: string, body: string) => Promise<boolean>;
}> = ({ wordings, canWrite, busy, onAsk }) => {
  const [editing, setEditing] = useState<Wording | null>(null);
  if (editing) {
    const original = wordings.find((item) => item.eventKey === editing.eventKey);
    const same = original?.title === editing.title && original?.body === editing.body;
    return (
      <div className="customer-messages__write">
        <form
          className="customer-messages__card"
          aria-label={editing.name}
          onSubmit={(event) => {
            event.preventDefault();
            void onAsk(editing.eventKey, editing.title.trim(), editing.body.trim()).then(
              (worked) => {
                if (worked) setEditing(null);
              },
            );
          }}
        >
          <h2>{editing.name}</h2>
          <Field label="Title" htmlFor="ca-title">
            <input
              id="ca-title"
              maxLength={60}
              value={editing.title}
              onChange={(event) => setEditing({ ...editing, title: event.target.value })}
            />
          </Field>
          <Field
            label="Message"
            htmlFor="ca-body"
            hint={`You can use ${editing.blanks.map((blank) => `{${blank}}`).join(', ')}. The system fills them in. Words inside [ ] are left out when there is nothing to fill in.`}
          >
            <textarea
              id="ca-body"
              rows={5}
              maxLength={500}
              value={editing.body}
              onChange={(event) => setEditing({ ...editing, body: event.target.value })}
            />
          </Field>
          <div className="customer-messages__actions">
            <Button
              type="submit"
              variant="primary"
              disabled={
                busy || same || editing.title.trim().length < 3 || editing.body.trim().length < 3
              }
            >
              {busy ? 'Sending…' : 'Send for approval'}
            </Button>
            <Button disabled={busy} onClick={() => setEditing({ ...editing, ...editing.standard })}>
              Use the first wording
            </Button>
            <Button disabled={busy} onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
        <PhonePreview title={editing.title} body={exampleOf(editing.body)} />
      </div>
    );
  }
  return (
    <>
      <p className="customer-messages__intro">
        The app sends these by itself. The names and amounts below are only examples.
      </p>
      <ul className="customer-messages__list">
        {wordings.map((item) => (
          <li key={item.eventKey}>
            <div>
              <h3>{item.name}</h3>
              <p>
                <strong>{item.title}</strong> {item.example}
              </p>
              {item.waiting ? <small>A new wording is waiting for approval.</small> : null}
            </div>
            {canWrite && !item.waiting ? (
              <Button
                size="sm"
                aria-label={`Change the wording: ${item.name}`}
                onClick={() => setEditing(item)}
              >
                Change
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
};

/** Fills the blanks with the same samples the server uses, for the picture beside the form. */
function exampleOf(body: string): string {
  const samples: Record<string, string> = {
    amount: '₦2,500.00',
    name: 'Ada Okafor',
    note: 'Lunch',
    reason: 'there was not enough money in your wallet',
    stopped: 'It has now been stopped.',
  };
  return body
    .replace(/[[\]]/g, '')
    .replace(/\{([a-z]+)\}/g, (whole, blank: string) => samples[blank] ?? whole);
}
