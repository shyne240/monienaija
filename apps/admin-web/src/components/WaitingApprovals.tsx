import { PersonName } from './PersonName';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '../design-system/primitives';
import { ErrorState, LoadingState } from '../design-system/workflow-states';
import { ApiClient } from '../services/api-client';
import { lagosDateTime } from '../utils/display-time';
import { plainWords } from '../utils/plain-words';
import { approvalWords } from './approval-words';
import {
  resolveCommercialExecutionTarget,
  type PrivilegedApprovalItem,
} from './CommercialApprovalInbox';
import './waiting-approvals.css';

type Item = PrivilegedApprovalItem & { requesterName?: string | null };
/**
 * Where an approved change is put into use. Institution changes carry everything the finishing step
 * needs, so the approver does not have to look for the institution's own page.
 */
function finishTarget(item: Item): ReturnType<typeof resolveCommercialExecutionTarget> {
  const details = (item.policy?.requestDetails ?? {}) as Record<string, unknown>;
  const institutionId = typeof details.institutionId === 'string' ? details.institutionId : '';
  const base = { approvalId: item.id, reason: item.reason };
  if (item.actionType === 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE' && institutionId)
    return {
      path: `/internal/institutions/${encodeURIComponent(institutionId)}/lifecycle`,
      body: { ...base, targetStatus: details.targetStatus },
      requiredFunction: 'institution.lifecycle.approve',
    };
  if (
    item.actionType === 'INSTITUTION_AGENT_AFFILIATION_CHANGE' &&
    institutionId &&
    typeof details.agentId === 'string'
  )
    return {
      path: `/internal/agent-affiliations/${encodeURIComponent(details.agentId)}/execute`,
      body: {
        ...base,
        institutionId,
        changeKind: details.changeKind,
        evidenceType: details.evidenceType,
        evidenceReference: details.evidenceReference,
      },
      requiredFunction: 'institution.affiliation.approve',
    };
  if (
    item.actionType === 'WALLET_INSTITUTION_ATTRIBUTION' &&
    institutionId &&
    typeof details.walletId === 'string'
  )
    return {
      path: `/internal/institutions/${encodeURIComponent(institutionId)}/wallet-attributions/execute`,
      body: {
        ...base,
        walletId: details.walletId,
        evidenceType: details.evidenceType,
        evidenceReference: details.evidenceReference,
      },
      requiredFunction: 'institution.attribution.approve',
    };
  // A link that reuses old KYC papers needs their numbers typed again, on the institution's page.
  if (
    item.actionType === 'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE' &&
    institutionId &&
    typeof details.customerId === 'string' &&
    details.kycReuseAuthorized === false
  )
    return {
      path: `/internal/institutions/${encodeURIComponent(institutionId)}/enrolments/execute`,
      body: {
        approvalId: item.id,
        statusReason: item.reason,
        customerId: details.customerId,
        reference: details.reference,
        targetStatus: details.targetStatus,
        ...(details.financialEligibility
          ? { financialEligibility: details.financialEligibility }
          : {}),
      },
      requiredFunction: 'institution.enrolment.approve',
    };
  if (item.actionType === 'CUSTOMER_CLASS_TIER_DEFAULTS_CONFIGURE' && details.tierDefaults)
    return {
      path: `/internal/customer-classes/tier-defaults/proposals/${encodeURIComponent(item.id)}/execute`,
      body: { tierDefaults: details.tierDefaults, reason: details.reason ?? item.reason },
      requiredFunction: 'customer.manage_classes',
    };
  if (item.actionType === 'LEDGER_JOURNAL_REVERSAL' && item.resourceId)
    return {
      path: `/ledger/journals/${encodeURIComponent(item.resourceId)}/reversal`,
      body: base,
      requiredFunction: 'privileged:approve',
    };
  return resolveCommercialExecutionTarget(item);
}

/** Agent money has its own list, because refusing it also has to release the request itself. */
const ELSEWHERE = /^AGENT_(DE)?FUND/;

/**
 * Everything waiting for this approver, in plain words, with Approve and Refuse on each one.
 * A fee, commission, limit, reward or service change is put into use in the same step.
 */
export const WaitingApprovals: React.FC<{
  principalId?: string;
  scopes: string[];
  canDecide: boolean;
  refreshToken: number;
  onDecided: () => void;
}> = ({ principalId, scopes, canDecide, refreshToken, onDecided }) => {
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [late, setLate] = useState(0);
  const [names, setNames] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [refusing, setRefusing] = useState<Item | null>(null);
  const [why, setWhy] = useState('');
  const [message, setMessage] = useState<{ good: boolean; text: string } | null>(null);
  /** Decisions whose answer was lost: never offered again until the list is read afresh. */
  const [unsure, setUnsure] = useState<string[]>([]);
  const generation = useRef(0);
  const seesProducts = scopes.includes('product.view');
  const seesClasses = scopes.includes('customer.manage_classes');

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setProblem('');
    try {
      const page = await ApiClient.get<{ items?: Item[]; total?: number }>(
        '/internal/a2/workforce/approvals?status=REQUESTED&limit=100',
      );
      if (mine !== generation.current) return;
      if (!Array.isArray(page?.items)) throw new Error('unreadable');
      // The server marks a request as too old only when someone answers it, so sort them out here.
      const tooOld = (item: Item) =>
        Boolean(item.expiresAt) && Date.parse(item.expiresAt!) <= Date.now();
      const old = page.items.filter(tooOld).length;
      setLate(old);
      setItems(page.items.filter((item) => !ELSEWHERE.test(item.actionType) && !tooOld(item)));
      setTotal((page.total ?? page.items.length) - old);
      setUnsure([]);
    } catch {
      if (mine === generation.current) setProblem('The requests could not be loaded.');
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load, refreshToken]);
  useEffect(() => {
    if (!seesProducts) return;
    let live = true;
    ApiClient.get<{ data?: Array<{ code?: string; name?: string }> }>(
      '/internal/products?page=1&limit=100',
    )
      .then((page) => {
        if (live)
          setNames((before) => ({
            ...before,
            ...Object.fromEntries(
              (page?.data ?? []).map((row) => [row.code, row.name ?? row.code]),
            ),
          }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seesProducts]);
  useEffect(() => {
    if (!seesClasses) return;
    let live = true;
    // A request for starting classes names each class by its id, so the names are read here.
    ApiClient.get<Array<{ id: string; name: string }>>('/internal/customer-classes')
      .then((rows) => {
        if (live && Array.isArray(rows))
          setNames((before) => ({
            ...before,
            ...Object.fromEntries(rows.map((row) => [row.id, row.name])),
          }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seesClasses]);

  const serviceName = (code: string) => names[code] ?? plainWords(code);

  /** Returns what happened, in one of four words the caller can add up. */
  const decide = async (
    item: Item,
    decision: 'approve' | 'reject',
    comment: string,
  ): Promise<'done' | 'approved' | 'refused' | 'unsure'> => {
    const wanted = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    try {
      const answer = await ApiClient.post<{ reason?: string; approval?: { status?: string } }>(
        `/internal/a2/workforce/approvals/${encodeURIComponent(item.id)}/${decision}`,
        { comment: comment || undefined, expectedVersion: item.version },
      );
      if (answer?.approval?.status !== wanted) return answer?.reason ? 'refused' : 'unsure';
    } catch (error) {
      const status = (error as { status?: number })?.status;
      return typeof status === 'number' && status >= 400 && status < 500 ? 'refused' : 'unsure';
    }
    if (decision === 'reject') return 'done';
    const target = finishTarget(item);
    if (!target || !scopes.includes(target.requiredFunction)) return 'approved';
    try {
      await ApiClient.post(target.path, target.body);
      return 'done';
    } catch {
      return 'approved';
    }
  };

  const run = async (list: Item[], decision: 'approve' | 'reject', comment = '') => {
    if (busy) return;
    setBusy(list.length === 1 ? list[0]!.id : 'group');
    setMessage(null);
    const answers: string[] = [];
    // One after another, so a stop in the middle leaves the rest untouched.
    for (const item of list) {
      const answer = await decide(item, decision, comment);
      answers.push(answer);
      if (answer === 'unsure') {
        setUnsure((current) => [...current, item.id]);
        break;
      }
    }
    const count = (word: string) => answers.filter((answer) => answer === word).length;
    const said = [
      count('done')
        ? decision === 'reject'
          ? 'Refused. Nothing changes.'
          : list.length === 1
            ? list[0]!.actionType === 'LEDGER_JOURNAL_REVERSAL'
              ? 'Approved. The payment is reversed in the books.'
              : 'Approved. It is now in use.'
            : `${count('done')} approved and now in use.`
        : '',
      count('approved')
        ? list.length === 1 && !finishTarget(list[0]!)
          ? 'Approved. The person who asked can now finish it.'
          : `${count('approved')} approved but not in use yet. Open “Past decisions and other tools” below to finish it.`
        : '',
      count('refused')
        ? `${count('refused')} could not be decided. It may have changed or expired, or you asked for it yourself.`
        : '',
      count('unsure')
        ? 'The connection was lost while saving one answer. Check the list again before you try it.'
        : '',
    ].filter(Boolean);
    setMessage({ good: !count('refused') && !count('unsure'), text: said.join(' ') });
    setBusy('');
    setRefusing(null);
    setWhy('');
    if (!count('unsure')) {
      await load();
      onDecided();
    }
  };

  /** Changes sent together (the limits form sends one request for each amount) are shown together. */
  const groups: Item[][] = [];
  for (const item of items ?? []) {
    const details = item.policy?.requestDetails ?? {};
    const same = groups.find((group) => {
      const first = group[0]!;
      const other = first.policy?.requestDetails ?? {};
      return (
        /^LIMIT_RULE_/.test(item.actionType) &&
        /^LIMIT_RULE_/.test(first.actionType) &&
        first.requesterPrincipalId === item.requesterPrincipalId &&
        first.reason === item.reason &&
        other.limitProfileCode === details.limitProfileCode &&
        other.product === details.product &&
        Math.abs(Date.parse(first.requestedAt) - Date.parse(item.requestedAt)) < 5 * 60_000
      );
    });
    if (same) same.push(item);
    else groups.push([item]);
  }

  return (
    <section className="waiting-approvals" aria-label="Waiting for your answer">
      <div className="waiting-approvals__top">
        <h2>
          {items === null ? 'Waiting for your answer' : `Waiting for your answer (${items.length})`}
        </h2>
        <Button size="sm" disabled={Boolean(busy)} onClick={() => void load()}>
          Check again
        </Button>
      </div>
      {message ? (
        <p
          className={`waiting-approvals__message${message.good ? '' : ' is-problem'}`}
          role={message.good ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      ) : null}
      {late > 0 ? (
        <p className="waiting-approvals__none">
          {late === 1 ? '1 older request was' : `${late} older requests were`} not answered in time.
          The person who asked has to send it again.
        </p>
      ) : null}
      {problem ? (
        <ErrorState title={problem} description="Try again." onRetry={() => void load()} />
      ) : items === null ? (
        <LoadingState label="Loading requests…" rows={3} />
      ) : groups.length === 0 ? (
        <p className="waiting-approvals__none">Nothing is waiting for you.</p>
      ) : (
        <ul>
          {groups.map((group) => {
            const first = group[0]!;
            const parts = group.map((item) => approvalWords(item, serviceName));
            const facts = [
              ...new Map(
                parts.flatMap((part) => part.facts).map((fact) => [fact.join('|'), fact]),
              ).values(),
            ].sort((a, b) => Number(a[0] === 'Applies to') - Number(b[0] === 'Applies to'));
            const mine = first.requesterPrincipalId === principalId;
            const lost = group.some((item) => unsure.includes(item.id));
            return (
              <li key={first.id}>
                <div>
                  <h3>
                    {group.length > 1
                      ? parts[0]!.title.replace(/limit/, 'limits')
                      : parts[0]!.title}
                  </h3>
                  <dl>
                    {facts.map(([label, value]) => (
                      <div key={label + value}>
                        <dt>{label}</dt>
                        <dd>{label === 'Person' ? <PersonName id={value} /> : value}</dd>
                      </div>
                    ))}
                    {first.reason ? (
                      <div>
                        <dt>Reason</dt>
                        <dd>{first.reason}</dd>
                      </div>
                    ) : null}
                  </dl>
                  <p className="waiting-approvals__who">
                    Asked by {mine ? 'you' : (first.requesterName ?? 'a staff member')},{' '}
                    {lagosDateTime(first.requestedAt)}
                  </p>
                </div>
                {mine ? (
                  <p className="waiting-approvals__note">
                    You asked for this, so another person has to approve it.
                  </p>
                ) : /^ROLE_DEFINITION_/.test(first.actionType) ? (
                  <p className="waiting-approvals__note">Open Staff roles to answer this one.</p>
                ) : lost ? (
                  <p className="waiting-approvals__note">
                    Press “Check again” to see what happened.
                  </p>
                ) : canDecide ? (
                  <div className="waiting-approvals__actions">
                    <Button
                      variant="primary"
                      disabled={Boolean(busy)}
                      aria-label={`Approve: ${parts[0]!.title}`}
                      onClick={() => void run(group, 'approve')}
                    >
                      {busy === first.id || (busy === 'group' && group.length > 1)
                        ? 'Saving…'
                        : 'Approve'}
                    </Button>
                    <Button
                      disabled={Boolean(busy)}
                      aria-label={`Refuse: ${parts[0]!.title}`}
                      onClick={() => {
                        setRefusing(first);
                        setWhy('');
                      }}
                    >
                      Refuse
                    </Button>
                  </div>
                ) : null}
                {refusing?.id === first.id ? (
                  <form
                    className="waiting-approvals__why"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (why.trim()) void run(group, 'reject', why.trim());
                    }}
                  >
                    <label>
                      Why are you refusing it?
                      <input
                        autoFocus
                        value={why}
                        maxLength={500}
                        onChange={(event) => setWhy(event.target.value)}
                      />
                    </label>
                    <Button type="submit" variant="danger" disabled={!why.trim() || Boolean(busy)}>
                      Refuse it
                    </Button>
                    <Button type="button" onClick={() => setRefusing(null)}>
                      Cancel
                    </Button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {items && total > 100 ? (
        <p className="waiting-approvals__none">Showing the newest 100 of {total}.</p>
      ) : null}
    </section>
  );
};
