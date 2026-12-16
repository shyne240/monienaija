import { CommercialStageStrip } from './CommercialConfigChrome';
import { CommercialProposalDiff, type CommercialValueKind, type DiffRow } from './CommercialProposalDiff';
import React, { useEffect, useRef, useState } from 'react';

import { Button, StatusBadge } from '../../design-system/primitives';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  AUTHORING_CONTRACTS,
  AUTHORING_FIELDS,
  IMMUTABLE_ON_MODIFY,
  authoringActions,
  authoringPath,
  buildAuthoringPayload,
  buildModifyPayload,
  explainChangeState,
  historyActionFor,
  historyQuery,
  validateLimitAuthoringValues,
  validateProductAuthoringValues,
  type AuthoringDomain,
  type AuthoringFieldSpec,
} from './commercial-authoring-contract';

import { FeeTerms, feeRef, type FeeNames } from '../../components/FeeTerms';
import { CommissionTerms, CommissionBoundary } from '../../components/CommissionTerms';
import { RewardTerms, type ProductAvailability } from '../../components/RewardTerms';
import { CommissionTargetField } from './CommissionTargetField';
import {
  commissionDraft,
  commissionField,
  commissionLabel,
  commissionRef,
  amountKeys,
  scaledFields,
  reviewCommission,
  targetKeys,
  type CommissionNames,
} from './commission-operator-form';
import { FeeClassTargetField } from './FeeClassTargetField';
import { FeeCatalogueField, isFeeLookup } from './FeeCatalogueField';
import { feeDraft, feeField, reviewFee } from './fee-operator-form';
import { reviewReward, rewardDraft, rewardField, rewardWire } from './reward-operator-form';
import {
  feeWallTimeToInstant,
  instantToFeeWallTime,
  type FeeTimeZone,
} from '../../utils/fee-operator-time';
import { RULE_ID } from './commercial-registry-contract';
import { integerInput } from '../../utils/fee-operator-values';

/** Shape the backend returns from a maker phase. */
export interface ChangeRequestReceipt {
  approvalId?: string;
  id?: string;
  status: string;
  actionType: string;
  resourceType: string;
  resourceId: string | null;
  expiresAt?: string;
}

interface HistoryEntry {
  approvalId: string;
  actionType: string;
  status: string;
  reason: string;
  requestedAt: string;
  approvedAt: string | null;
  consumedAt: string | null;
  executed: boolean;
}

/**
 * Governed authoring surface for one commercial resource.
 *
 * The drawer performs the MAKER phase and shows the recorded lifecycle. It deliberately has no
 * "save" button that writes a rule directly, because no such governed route exists — and using a
 * direct write would bypass maker/checker separation.
 *
 * Approval and execution stay in the existing approvals screen, which already renders the shared
 * approval inbox and enforces FINANCE_CONTROLLER + MFA. That keeps exactly one implementation of
 * the decision flow.
 */
type ReviewedProduct = { name: string | null; state: ProductAvailability };

/**
 * What the catalogue says about the product being reviewed, read once when the operator asks for
 * the read-back. An inactive product is still in the catalogue, so it is reported as INACTIVE and
 * keeps the name it is listed under; only a code with no catalogue row is MISSING.
 */
async function resolveProduct(code: string, knownName: string | null): Promise<ReviewedProduct> {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return { name: knownName, state: 'UNKNOWN' };
  try {
    const product = await ApiClient.get<{ name?: string; status?: string; enabled?: boolean }>(
      `/internal/products/${encodeURIComponent(trimmed)}`,
    );
    const name =
      typeof product?.name === 'string' && product.name.trim() ? product.name : knownName;
    const active =
      product?.enabled === true && String(product?.status ?? '').toUpperCase() === 'ACTIVE';
    return { name, state: active ? 'ACTIVE' : 'INACTIVE' };
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'status' in err
        ? (err as { status?: number }).status
        : undefined;
    return { name: knownName, state: status === 404 ? 'MISSING' : 'UNKNOWN' };
  }
}

export const CommercialAuthoringDrawer: React.FC<{
  domain: AuthoringDomain;
  mode: 'create' | 'modify';
  /** Existing row for a modify; omitted for create. */
  record?: Record<string, unknown> | null;
  onClose: () => void;
  onRequested: (receipt: ChangeRequestReceipt) => void;
  onOpenApprovals?: () => void;
  /** 'page' renders the approved P17–P19 editor composition (breadcrumb, title, side column). */
  presentation?: 'drawer' | 'page';
}> = ({ domain, mode, record, onClose, onRequested, onOpenApprovals, presentation = 'drawer' }) => {
  const contract = AUTHORING_CONTRACTS[domain];
  const commission = domain === 'commissions';
  const reward = domain === 'rewards';
  const operatorReview = domain === 'fees' || commission || reward;
  const ruleKind = commission ? 'commission' : reward ? 'reward' : 'fee';
  const principal = useAuthStore((state) => state.principal);
  const [prefill] = useState(() => {
    try {
      const data = seedValues(domain, mode, record);
      for (const f of AUTHORING_FIELDS[domain])
        if (f.type === 'date-time' && data[f.key] != null)
          instantToFeeWallTime(String(data[f.key]), 'UTC');
      let initialZone: FeeTimeZone = operatorReview ? 'Africa/Lagos' : 'UTC';
      // At the extreme end of a four-digit year the Lagos projection can require a fifth digit.
      try {
        for (const f of AUTHORING_FIELDS[domain])
          if (f.type === 'date-time' && data[f.key])
            instantToFeeWallTime(String(data[f.key]), initialZone);
      } catch {
        initialZone = 'UTC';
      }
      return { data, problem: '', initialZone };
    } catch (err) {
      return {
        data: {},
        problem: `Cannot safely edit the stored terms: ${messageOf(err)}`,
        initialZone: 'UTC' as const,
      };
    }
  });
  const [values, setValues] = useState<Record<string, unknown>>(prefill.data);
  const [zone, setZone] = useState<FeeTimeZone>(prefill.initialZone);
  const [review, setReview] = useState<Record<string, unknown> | null>(null);
  // What the catalogue said about the product on the review screen. Captured once, when the
  // operator asks to review, so the read-back keeps naming the product that was reviewed even
  // after a refusal clears the draft (and so an inactive product is called inactive rather than
  // "not in the catalogue").
  const [reviewedProduct, setReviewedProduct] = useState<ReviewedProduct | null>(null);
  // Display labels come from the authorized selection, never from a guessed code and never in the signed-off payload.
  const [draftNames, setDraftNames] = useState<FeeNames & CommissionNames>(
    (record?.names as FeeNames) ?? {},
  );
  const [targetRefused, setTargetRefused] = useState(false);
  // Bumped when the catalogue may have moved under the operator (a product refusal, or returning
  // to editing after one) so the picker reloads instead of offering a product that just died.
  const [catalogueEpoch, setCatalogueEpoch] = useState(0);
  const [needsClassChoice, setNeedsClassChoice] = useState(false);
  const [unitNotice, setUnitNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<ChangeRequestReceipt | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState('');
  const requestId = useRef(0);

  const specs = AUTHORING_FIELDS[domain];

  /**
   * P05 rows, built only from what the screen genuinely holds: the saved `record` and the values
   * the operator is about to submit. Everything the authoring contract exposes as a comparable field
   * is included, which is the frame's point — a checker and a maker both need to see the fields that
   * did NOT move as well as the ones that did, because the scope and effective instant are part of
   * what a governance decision covers.
   *
   * Money is passed through as minor units and declared `kind: 'money'`; the diff formats it. Rates
   * are basis points with `kind: 'rate'`. That keeps the conversion in one place and prevents a
   * value being rendered as a bare integer somewhere an operator reads it as naira.
   */
  const diffRows: DiffRow[] = (() => {
    if (mode !== 'modify' || !record) return [];
    const rows: DiffRow[] = [];
    for (const spec of specs) {
      const current = (record as Record<string, unknown>)[spec.key];
      const proposed = values[spec.key];
      // Only fields the contract treats as authored values; join-only keys are not part of the
      // payload being approved.
      if (!(spec.key in (record as Record<string, unknown>)) && proposed === undefined) continue;
      const kind: CommercialValueKind =
        spec.type === 'boolean'
          ? 'boolean'
          : spec.type === 'date-time'
            ? 'instant'
            : /Minor$/.test(spec.key)
              ? 'money'
              : /BasisPoints$|Rate$|bps$/i.test(spec.key)
                ? 'rate'
                : 'text';
      /*
       * The spec label says "UTC", but this drawer renders and accepts instants in the operator's
       * chosen zone — the form itself rewrites the label the same way. Using the raw spec label here
       * put "(UTC, inclusive)" directly beside a value printed as "23:15 WAT", which reads as a
       * contradiction on the one field where being an hour out changes which day a fee applies.
       */
      const label =
        spec.type === 'date-time' && zone !== 'UTC'
          ? spec.label.replace('UTC', 'WAT · Lagos')
          : spec.label;
      // Narrowed explicitly: the DiffRow contract accepts only displayable primitives, and an
      // unexpected object here should read as "not comparable" rather than be stringified into
      // something an approver might mistake for a real value.
      const scalar = (v: unknown): string | number | boolean | null | undefined =>
        v === null || v === undefined || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
          ? v
          : undefined;
      rows.push({ label, current: scalar(current), proposed: scalar(proposed), kind });
    }
    return rows;
  })();
  // Choose the institution before loading its class choices; leave the wire contract untouched.
  const contextKeys = ['productCode', 'institutionId', 'customerClassCode'];
  const fields =
    domain === 'fees' && mode === 'create'
      ? [
          ...contextKeys.flatMap((key) => specs.filter((f) => f.key === key)),
          ...specs.filter((f) => !contextKeys.includes(f.key)),
        ]
      : specs;
  const immutable = IMMUTABLE_ON_MODIFY[domain];
  const actions = authoringActions({
    domain,
    mode,
    scopes: principal?.scopes ?? [],
    readOnlyPrincipal: principal?.readOnlyPrincipal === true,
  });
  const blocked = contract.capability !== 'GOVERNED_AUTHORING' || !!prefill.problem;
  const recordId =
    typeof record?.id === 'string'
      ? record.id
      : typeof record?.code === 'string'
        ? record.code
        : null;
  const version = typeof record?.version === 'number' ? record.version : null;

  const loadHistory = async () => {
    if (!recordId) return;
    const id = ++requestId.current;
    setHistoryError('');
    try {
      const action = historyActionFor(domain, mode);
      const result = await ApiClient.get<{ entries: HistoryEntry[] }>(
        historyQuery(action, recordId),
      );
      if (id === requestId.current) setHistory(result.entries ?? []);
    } catch (err) {
      if (id === requestId.current)
        setHistoryError(
          err && typeof err === 'object' && 'status' in err && err.status === 403
            ? 'The API denied read access to this change history for this session.'
            : `Change history could not be loaded: ${messageOf(err)}`,
        );
    }
  };

  useEffect(() => {
    void loadHistory();
    return () => {
      requestId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordId, domain, mode]);

  const submit = async () => {
    setError('');
    setValidation('');
    setFieldErrors({});
    setBusy(true);
    try {
      if (blocked || !contract.createPathTemplate)
        throw new Error(contract.reason ?? 'Authoring is not available for this resource.');
      if (mode === 'modify' && version === null)
        throw new Error(
          'This rule has no readable version, so a governed change cannot be bound to it.',
        );
      if (domain === 'products') {
        const productErrors = validateProductAuthoringValues(values, mode);
        const messages = Object.values(productErrors);
        if (messages.length > 0) {
          setFieldErrors(productErrors);
          setValidation(messages.join(' '));
          return;
        }
      }
      if (domain === 'limits') {
        const limitValues =
          mode === 'modify' && record?.isUnlimited === true && values.isUnlimited === undefined
            ? { ...values, isUnlimited: true }
            : values;
        const limitErrors = validateLimitAuthoringValues(limitValues, mode);
        const messages = Object.values(limitErrors);
        if (messages.length > 0) {
          setFieldErrors(limitErrors);
          setValidation(messages.join(' '));
          return;
        }
      }
      if (operatorReview && !review) {
        if (needsClassChoice)
          throw new Error('Choose a customer class or Any for the new institution.');
        // Read the product's catalogue state first, so the read-back appears complete with the
        // name and state it was reviewed under, never half-rendered while the API answers.
        const product = reward
          ? await resolveProduct(
              String(values.productCode ?? ''),
              draftNames.product ??
                (typeof record?.productName === 'string' ? record.productName : null),
            )
          : null;
        setReview(
          commission
            ? reviewCommission(values, record)
            : reward
              ? reviewReward(values, record, version)
              : reviewFee(values, record),
        );
        if (product) setReviewedProduct(product);
        return;
      }
      const checked = { ...values };
      if (!review)
        for (const f of fields)
          if (f.type === 'number' && typeof checked[f.key] === 'string')
            checked[f.key] = integerInput(checked[f.key] as string);
      // Rewards are authored in operator units (percent text, currency amounts); the governed
      // payload always carries the stored contract (basis points, minor-unit strings).
      const baseWireValues = reward ? rewardWire(checked) : checked;
      const wireValues =
        domain === 'limits' &&
        mode === 'modify' &&
        record?.isUnlimited === true &&
        baseWireValues.isUnlimited === undefined
          ? { ...baseWireValues, isUnlimited: true }
          : baseWireValues;
      const payload = review
        ? review
        : mode === 'create'
          ? buildAuthoringPayload(domain, wireValues)
          : buildModifyPayload(domain, wireValues, version as number);
      const path = authoringPath(domain, mode, record, values);
      const result =
        mode === 'create'
          ? await ApiClient.post<ChangeRequestReceipt>(path, payload)
          : await ApiClient.patch<ChangeRequestReceipt>(path, payload);
      const approvalId = result?.approvalId ?? result?.id;
      if (
        !approvalId ||
        result.status !== 'REQUESTED' ||
        (operatorReview &&
          (!RULE_ID.test(approvalId) ||
            result.actionType !== contract.actions[mode] ||
            result.resourceId !== (mode === 'modify' ? recordId : null)))
      )
        throw new Error('The API did not return a governed change request.');
      const normalized = { ...result, approvalId };
      setReceipt(normalized);
      onRequested(normalized);
      await loadHistory();
    } catch (err) {
      if (
        operatorReview &&
        mode === 'create' &&
        review &&
        // Fees and commissions refuse a target they cannot resolve. A reward's product is
        // validated by the API, so its refusal text is the one the operator must read.
        !reward &&
        err &&
        typeof err === 'object' &&
        'status' in err &&
        err.status === 404
      ) {
        setTargetRefused(true);
        setError(
          `This ${ruleKind} target is unavailable in your current scope. No proposal was recorded. Go back to editing and choose a target again.`,
        );
        return;
      }
      if (reward && mode === 'create') {
        // The product may have been withdrawn while this proposal was on screen. Reload the
        // picker and drop the withdrawn selection, so going back cannot silently resubmit it.
        setCatalogueEpoch((n) => n + 1);
        setValues((prev) => ({ ...prev, productCode: '' }));
        setDraftNames((prev) => ({ ...prev, product: null }));
      }
      const text = messageOf(err);
      // Format problems the operator can fix are separated from backend refusals.
      if (
        /must be|must match|is required|should not be empty|reason of|requires a value|choose a product|choose a customer class/i.test(
          text,
        )
      )
        setValidation(text);
      else setError(text);
    } finally {
      setBusy(false);
    }
  };

  const state = explainChangeState({
    approvalStatus: receipt?.status ?? null,
    effectiveFrom: typeof values.effectiveFrom === 'string' ? values.effectiveFrom : null,
    effectiveTo: typeof values.effectiveTo === 'string' ? values.effectiveTo : null,
    isActive: values.isActive === undefined ? null : values.isActive === true,
  });
  const requestAction = actions.find((action) => action.phase === 'request');

  const exactPayloadCallout =
    commission || reward || domain === 'products' ? (
      <div className="mn-cfg__note commercial-authoring__exact-note" role="note">
        <strong>Exact payload before approval</strong>
        <span>
          Retain the actual DTO fields, bounds, version and independent governance. No defaults or
          policy values are invented.
        </span>
      </div>
    ) : null;
  const afterPanel =
    commission || reward || domain === 'products' ? (
              <aside aria-label="After application" className="commercial-authoring__after">
                <h3>After application</h3>
                <dl className="commercial-authoring__after-rows">
                  <div>
                    <dt>Result</dt>
                    <dd>New saved {domain === 'products' ? 'product' : 'rule'} version</dd>
                  </div>
                  <div>
                    <dt>Effective state</dt>
                    <dd>From server policy</dd>
                  </div>
                  <div>
                    <dt>Registry</dt>
                    <dd>Reload the {domain === 'products' ? 'product' : 'rule type'}</dd>
                  </div>
                </dl>
                <p className="commercial-authoring__after-note">
                  A new saved version exists only after the independent checker approves and the change
                  is executed. The date and flag saved on the record decide the effective state.
                  Reload the corresponding {domain === 'products' ? 'product' : 'rule type'} after execution.
                </p>
              </aside>
    ) : null;
  const backLabel = domain === 'products' ? 'Back to products' : 'Back to rules';
  const pageTitle =
    domain === 'commissions'
      ? 'Commission rule editor'
      : domain === 'rewards'
        ? 'Reward rule editor'
        : domain === 'products'
          ? 'Product configuration editor'
          : `${contract.resource} editor`;
  const pageLede =
    domain === 'commissions'
      ? 'Prepare the actual rule type; do not force its fields into the fee form.'
      : domain === 'rewards'
        ? 'Prepare the actual reward rule; do not force its fields into the fee form.'
        : 'Prepare the product configuration; the reviewer sees the exact change before approval.';
  const bodyNode = (
        <div className="commercial-detail__body commercial-authoring">
          {/*
            Approved frame P04 puts the four-stage strip above the form so stage 1 of 4 is unmissable.
            The drawer already carried the same stages as an ordered list; the strip is the frame's
            visual form of it and sits first, with the prose retained below for the detail.
          */}
          <CommercialStageStrip
            current={review ? 'review' : 'prepare'}
            savedResultLabel={receipt ? 'Proposal recorded' : undefined}
          />
          {!review && (
            <div className="commercial-authoring__boundary" role="note">
              <strong>Nothing is written until two people agree</strong>
              <ol>
                <li>
                  You submit a <b>proposal</b>. It is fingerprinted with the exact fields below and
                  does not change any configuration.
                </li>
                <li>
                  A <b>different</b> Finance Controller approves it in the approvals screen. The maker
                  cannot approve their own request, and the decision requires MFA.
                </li>
                <li>
                  An authorized executor applies the approved request. Any change to the payload, a
                  replay, or a stale version is refused by the API.
                </li>
              </ol>
              <p>{contract.note}</p>
              {commission && <CommissionBoundary />}
            </div>
          )}

          {blocked && (
            <div className="commercial-state commercial-state--error" role="alert">
              <strong>Authoring is unavailable here.</strong>
              <p>{prefill.problem || contract.reason}</p>
            </div>
          )}

          {!blocked && requestAction && !requestAction.entitled && (
            <div className="commercial-state commercial-state--error" role="alert">
              {requestAction.unavailableReason}
            </div>
          )}

          {review && operatorReview ? (
            <section className="fee-readback" aria-label={receipt ? 'Maker receipt' : 'Maker review'}>
              <p className="commercial-kicker">
                {receipt ? 'MAKER RECEIPT' : 'MAKER REVIEW · NOT SUBMITTED'}
              </p>
              <h3>{`${mode === 'create' ? 'Create' : 'Change'} ${ruleKind} rule`}</h3>
              <strong>{receipt ? 'Awaiting review' : 'Review your proposal'}</strong>
              <p>
                {receipt
                  ? 'Proposal recorded. Waiting for an independent Finance Controller. The live rule has not changed.'
                  : 'Check these terms before sending them to an independent reviewer. Nothing has been applied.'}
              </p>
              {reward ? (
                // The same read-back the checker and the saved rule show, formatted from the stored
                // contract (basis points, minor units) rather than from the operator's text.
                <RewardTerms
                  terms={{ ...record, ...review }}
                  productName={
                    reviewedProduct?.name ??
                    draftNames.product ??
                    (typeof record?.productName === 'string' ? record.productName : null)
                  }
                  productState={reviewedProduct?.state ?? null}
                />
              ) : commission ? (
                <CommissionTerms terms={{ ...record, ...review }} names={draftNames} />
              ) : (
                <FeeTerms terms={{ ...record, ...review }} names={draftNames} />
              )}
              <p>
                <strong>Reason:</strong> {String(review.reason)}
              </p>
              {/*
                Approved frame P05, placed where it actually helps: the maker's own review step of a
                MODIFY, where both the saved record and the proposed values are already in hand.
                It is not shown for a create — there is nothing to compare against, and a table whose
                every CURRENT cell read "Not configured" would imply a rule already existed.
              */}
              {mode === 'modify' && record && diffRows.length > 0 ? (
                <>
                  <CommercialProposalDiff
                    heading="CURRENT / PROPOSED"
                    rows={diffRows}
                    reason={review.reason === undefined ? null : String(review.reason)}
                  />
                  {/*
                    The modify contract drops a fixed set of keys regardless of what the drawer holds
                    (IMMUTABLE_ON_MODIFY — product, currency, target scope and effective instant for a
                    fee). Those rows can therefore read "CHANGED" while the submitted payload will not
                    carry them, which would tell an approver the opposite of what will happen. Saying so
                    once under the table is more useful than hiding the rows: the frame wants the scope
                    and instant visible, and a reader also needs to know they are fixed on this path.
                  */}
                  <p className="mn-cfg__note" role="note">
                    <span>
                      {immutable.length} of these fields are fixed on a change — they define what the
                      rule <em>is</em>, so the submitted proposal cannot carry them: it contains only the
                      modifiable fields plus the reason and the loaded version. Where a fixed field reads
                      differently above, it is context for the reviewer, not a proposed edit.
                    </span>
                  </p>
                </>
              ) : null}
              {record && (
                <p>
                  Changes to v{String(record.version)}:{' '}
                  {Object.keys(review)
                    .filter((k) => k !== 'version' && k !== 'reason')
                    .join(', ') || 'no term changes'}
                </p>
              )}
              {receipt?.approvalId ? (
                <div className="fee-reference">
                  <a
                    href={(commission ? commissionRef : feeRef)('proposal', receipt.approvalId)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open proposal for checker
                  </a>
                  <details>
                    <summary>Proposal reference</summary>
                    <code>{receipt.approvalId}</code>
                  </details>
                </div>
              ) : (
                <div className="fee-steps">
                  <Button
                    onClick={() => void submit()}
                    disabled={busy || targetRefused || requestAction?.entitled === false}
                  >
                    {busy ? 'Submitting…' : 'Submit for approval'}
                  </Button>
                  <Button
                    onClick={() => {
                      if (targetRefused) {
                        if (!commission) {
                          setNeedsClassChoice(true);
                          setValues((prev) => ({ ...prev, customerClassCode: '' }));
                        }
                        // Keep the selected agent ID; a refused specific target must not become a wildcard.

                        setTargetRefused(false);
                      }
                      setReview(null);
                      setReviewedProduct(null);
                      setError('');
                      setValidation('');
                    }}
                    disabled={busy}
                  >
                    Back to editing
                  </Button>
                </div>
              )}
              {(error || validation) && <p role="alert">{error || validation}</p>}
            </section>
          ) : receipt ? (
            <section className="commercial-authoring__receipt" aria-live="polite">
              <h3>Proposal recorded</h3>
              <p>
                Approval <code>{receipt.approvalId}</code> is <b>{state.headline.toLowerCase()}</b>.
              </p>
              <p>{state.detail}</p>
              <dl>
                <div>
                  <dt>Governed action</dt>
                  <dd>{receipt.actionType}</dd>
                </div>
                <div>
                  <dt>Resource</dt>
                  <dd>
                    {receipt.resourceType}
                    {receipt.resourceId ? ` · ${receipt.resourceId}` : ' · new'}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge tone="warning" shape="hollow">
                      {receipt.status}
                    </StatusBadge>
                  </dd>
                </div>
              </dl>
              {onOpenApprovals && (
                <Button size="sm" onClick={onOpenApprovals}>
                  Open the approvals screen
                </Button>
              )}
            </section>
          ) : (
            <form
              className="commercial-authoring__form"
              aria-label={`${contract.resource} ${mode} form`}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {operatorReview && (
                <div className="commercial-authoring__field">
                  <label htmlFor="fee-zone">Entry timezone</label>
                  <select
                    id="fee-zone"
                    value={zone}
                    onChange={(e) => {
                      const next = e.target.value as FeeTimeZone;
                      try {
                        for (const key of ['effectiveFrom', 'effectiveTo'])
                          if (values[key]) instantToFeeWallTime(String(values[key]), next);
                        setZone(next);
                        setValidation('');
                      } catch (err) {
                        setValidation(messageOf(err));
                      }
                    }}
                  >
                    <option value="Africa/Lagos">Lagos (WAT)</option>
                    <option value="UTC">UTC</option>
                  </select>
                  <small>Switching clocks does not move the scheduled instant.</small>
                </div>
              )}
              {unitNotice && <p role="status">{unitNotice}</p>}
              {fields.map((spec) => {
                const field =
                  domain === 'fees'
                    ? feeField(spec, values)
                    : commission
                      ? commissionField(spec, values)
                      : reward
                        ? rewardField(spec, values)
                        : spec;
                if (!field) return null;
                const disabled =
                  blocked ||
                  requestAction?.entitled === false ||
                  busy ||
                  (mode === 'modify' && immutable.includes(field.key));
                if (commission && targetKeys.some((k) => k === field.key))
                  return field.key === 'agentClassId' ? (
                    <CommissionTargetField
                      key="commission-target"
                      values={values}
                      names={draftNames}
                      disabled={disabled}
                      immutable={mode === 'modify'}
                      onChange={(k, id, name) => {
                        setValues((prev) => ({
                          ...prev,
                          agentId: '',
                          agentClassId: '',
                          aggregatorId: '',
                          ...(k ? { [k]: id } : {}),
                        }));
                        setDraftNames((prev) => ({
                          ...prev,
                          agent: name ?? null,
                          agentClass: null,
                          aggregator: null,
                        }));
                      }}
                    />
                  ) : null;
                if (domain === 'fees' && mode === 'create' && field.key === 'customerClassCode')
                  return (
                    <FeeClassTargetField
                      key={'class:' + String(values.institutionId ?? '')}
                      institutionId={String(values.institutionId ?? '')}
                      value={String(values.customerClassCode ?? '')}
                      disabled={disabled}
                      needsChoice={needsClassChoice}
                      selectedName={draftNames.customerClass}
                      onSelectName={(name) =>
                        setDraftNames((prev) => ({ ...prev, customerClass: name }))
                      }
                      onChange={(code) => {
                        setNeedsClassChoice(false);
                        setValues((prev) => ({ ...prev, customerClassCode: code }));
                      }}
                    />
                  );
                if (
                  (domain === 'fees' || ((commission || reward) && field.key === 'productCode')) &&
                  mode === 'create' &&
                  isFeeLookup(field.key)
                )
                  return (
                    <FeeCatalogueField
                      key={reward ? `${field.key}:${catalogueEpoch}` : field.key}
                      field={field.key}
                      selectableOnly={reward}
                      onSelectName={(name) =>
                        setDraftNames((prev) => ({
                          ...prev,
                          [field.key === 'productCode'
                            ? 'product'
                            : field.key === 'agentClassId'
                              ? 'agentClass'
                              : 'institution']: name,
                          ...(field.key === 'institutionId' ? { customerClass: null } : {}),
                        }))
                      }
                      disabled={disabled}
                      value={String(values[field.key] ?? '')}
                      onChange={(v) => {
                        // A refusal names the product that was submitted; picking another one makes
                        // that message stale, so it cannot sit above a different selection.
                        if (field.key === 'productCode') {
                          setError('');
                          setValidation('');
                        }
                        if (
                          field.key === 'institutionId' &&
                          v !== values.institutionId &&
                          (values.customerClassCode || needsClassChoice)
                        ) {
                          setNeedsClassChoice(true);
                          setValues((prev) => ({ ...prev, institutionId: v, customerClassCode: '' }));
                        } else setValues((prev) => ({ ...prev, [field.key]: v }));
                      }}
                    />
                  );
                return (
                  <AuthoringField
                    key={field.key}
                    zone={zone}
                    optionLabel={commission ? commissionLabel : undefined}
                    field={
                      field.type === 'date-time' && operatorReview
                        ? {
                            ...field,
                            label: field.label.replace('UTC', zone === 'UTC' ? 'UTC' : 'WAT · Lagos'),
                          }
                        : commission && field.key === 'productCode' && mode === 'modify'
                          ? { ...field, label: 'Product' }
                          : reward && field.key === 'productCode' && mode === 'modify'
                            ? {
                                ...field,
                                hint: 'The product is fixed on a saved rule — create a new rule to target a different product.',
                              }
                            : field
                    }
                    value={
                      commission && field.key === 'productCode' && mode === 'modify'
                        ? (draftNames.product ?? values.productCode)
                        : reward && field.key === 'productCode' && mode === 'modify'
                          ? // Reopened rule: name the stored product, and say plainly when the code
                            // is no longer in the catalogue instead of showing a bare string.
                            typeof record?.productName === 'string' && record.productName
                            ? `${record.productName} (${String(values.productCode)})`
                            : `${String(values.productCode ?? '')} — not in the product catalogue (shown as recorded)`
                          : values[field.key]
                    }
                    disabled={disabled}
                    fieldError={fieldErrors[field.key]}
                    suffix={
                      mode === 'modify' && immutable.includes(field.key)
                        ? 'Immutable after creation — create a new rule instead.'
                        : undefined
                    }
                    onChange={(value) => {
                      const next =
                        field.uppercase && typeof value === 'string' ? value.toUpperCase() : value;
                      if (
                        fieldErrors[field.key] ||
                        (domain === 'limits' &&
                          ((field.key === 'dimension' &&
                            (fieldErrors.limitValueMinor || fieldErrors.limitValueCount)) ||
                            (field.key === 'effectiveFrom' && fieldErrors.effectiveTo)))
                      ) {
                        setFieldErrors((prev) => {
                          const updated = { ...prev };
                          delete updated[field.key];
                          if (domain === 'limits' && field.key === 'dimension') {
                            delete updated.limitValueMinor;
                            delete updated.limitValueCount;
                          }
                          if (domain === 'limits' && field.key === 'effectiveFrom') {
                            delete updated.effectiveTo;
                          }
                          if (Object.keys(updated).length === 0) setValidation('');
                          return updated;
                        });
                      }
                      const unitChange =
                        operatorReview &&
                        field.key === 'currency' &&
                        (values.currency === 'NGN') !== (next === 'NGN');
                      if (unitChange)
                        setUnitNotice(
                          'Currency unit changed. Re-enter any flat, minimum and maximum amounts.',
                        );
                      setValues((prev) => ({
                        ...prev,
                        ...(unitChange
                          ? commission
                            ? Object.fromEntries(amountKeys.map((k) => [k, '']))
                            : reward
                              ? {
                                  flatRewardMinor: '',
                                  minimumRewardMinor: '',
                                  maximumRewardMinor: '',
                                }
                              : { flatFeeMinor: '', minimumFeeMinor: '', maximumFeeMinor: '' }
                          : {}),
                        ...(commission && field.key === 'calculationModel'
                          ? Object.fromEntries(scaledFields.map((k) => [k, '']))
                          : {}),
                        [field.key]: next,
                      }));
                    }}
                  />
                );
              })}
              {presentation === 'drawer' && afterPanel}
              {exactPayloadCallout}
              {validation && (
                <p className="commercial-authoring__validation" role="alert">
                  {validation}
                </p>
              )}
              {error && (
                <p className="commercial-authoring__error" role="alert">
                  {error}
                </p>
              )}
              <div className="commercial-authoring__actions">
                <Button
                  type="submit"
                  size="sm"
                  disabled={blocked || busy || requestAction?.entitled === false}
                >
                  {busy
                    ? 'Submitting…'
                    : operatorReview
                      ? `Review ${ruleKind} proposal`
                      : 'Submit for approval'}
                </Button>
                <Button size="sm" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {recordId && (
            <section className="commercial-authoring__history" aria-label="Change history">
              <h3>Change history</h3>
              {historyError && (
                <p className="commercial-authoring__error" role="alert">
                  {historyError}
                </p>
              )}
              {history === null ? (
                <p>Loading recorded changes…</p>
              ) : history.length === 0 ? (
                <p>
                  No governed change has been recorded for this {contract.resource.toLowerCase()} yet.
                  Existing configuration may predate governance.
                </p>
              ) : (
                <ol>
                  {history.map((entry) => {
                    const explanation = explainChangeState({
                      approvalStatus: entry.status,
                      effectiveFrom: null,
                      effectiveTo: null,
                      isActive: true,
                    });
                    return (
                      <li key={entry.approvalId}>
                        <StatusBadge tone={entry.executed ? 'success' : 'neutral'} shape="square">
                          {explanation.headline}
                        </StatusBadge>{' '}
                        <strong>{entry.actionType}</strong>
                        <p>{entry.reason}</p>
                        <p className="commercial-authoring__meta">
                          Requested <time>{entry.requestedAt}</time>
                          {entry.approvedAt ? ` · approved ${entry.approvedAt}` : ''}
                          {entry.consumedAt ? ` · applied ${entry.consumedAt}` : ''}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}
        </div>
  );
  if (presentation === 'page') {
    return (
      <section className="commercial-editor-page" aria-label={pageTitle}>
        <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
          <span>Pricing</span>
          <span className="mn-cfg__crumb-sep" aria-hidden="true">/</span>
          <span aria-current="page">{pageTitle}</span>
        </nav>
        <div className="commercial-editor-page__head">
          <div>
            <h1 className="mn-cfg__title">{pageTitle}</h1>
            <p className="mn-cfg__lede">{pageLede}</p>
          </div>
          <Button size="sm" onClick={onClose} disabled={busy}>
            {backLabel}
          </Button>
        </div>
        <div className="commercial-editor-page__grid">
          <div className="commercial-editor-page__draft">
            {!review && !receipt && (
              <h2 className="commercial-editor-page__card-title">Rule-specific draft</h2>
            )}
            {bodyNode}
          </div>
          <div className="commercial-editor-page__side">{afterPanel}</div>
        </div>
      </section>
    );
  }
  return (
    <WorkspaceDrawer
      label={`${contract.resource} authoring`}
      onDismiss={() => {
        if (!busy) onClose();
      }}
    >
      <header className="commercial-detail__header">
        <div>
          <p className="commercial-kicker">
            {blocked ? 'READ-ONLY RESOURCE' : 'GOVERNED AUTHORING'}
          </p>
          <h2>
            {domain === 'fees' && mode === 'create'
              ? 'Create fee rule'
              : `${mode === 'create' ? 'Propose a new' : 'Propose a change to this'} ${contract.resource.toLowerCase()}`}
          </h2>
        </div>
        <Button size="sm" onClick={onClose} disabled={busy}>
          Close
        </Button>
      </header>
      {bodyNode}
    </WorkspaceDrawer>
  );
};

const AuthoringField: React.FC<{
  field: AuthoringFieldSpec;
  zone: FeeTimeZone;
  value: unknown;
  disabled: boolean;
  fieldError?: string;
  suffix?: string;
  optionLabel?: (v: string) => string;
  onChange: (value: unknown) => void;
}> = ({ field, zone, value, disabled, fieldError, suffix, optionLabel, onChange }) => {
  const id = `authoring-${field.key}`;
  const hint = [field.hint, suffix].filter(Boolean).join(' ');
  const describedBy = [hint ? `${id}-hint` : '', fieldError ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  const common = {
    id,
    name: field.key,
    disabled,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': fieldError ? true : undefined,
    required: field.required,
  };
  return (
    <div className="commercial-authoring__field">
      <label htmlFor={id}>
        {field.label}
        {field.required ? ' *' : ''}
      </label>
      {field.type === 'select' ? (
        <select
          {...common}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Not set</option>
          {disabled &&
            optionLabel &&
            typeof value === 'string' &&
            value &&
            !field.options?.includes(value) && (
              <option value={value} disabled>
                {optionLabel(value)}
              </option>
            )}
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {optionLabel ? optionLabel(option) : option}
            </option>
          ))}
        </select>
      ) : field.type === 'textarea' ? (
        <textarea
          {...common}
          rows={3}
          maxLength={500}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : field.type === 'boolean' ? (
        <input
          {...common}
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
      ) : (
        <input
          {...common}
          type={
            field.type === 'number'
              ? 'number'
              : field.type === 'date-time'
                ? 'datetime-local'
                : 'text'
          }
          inputMode={field.type === 'number' ? 'numeric' : undefined}
          pattern={field.pattern}
          step={field.type === 'date-time' ? '0.001' : undefined}
          value={toInputValue(field, value, zone)}
          onChange={(event) => {
            const el = event.currentTarget;
            try {
              el.setCustomValidity('');
              onChange(
                field.type === 'date-time' ? feeWallTimeToInstant(el.value, zone) : el.value,
              );
            } catch (err) {
              el.setCustomValidity(messageOf(err));
              el.reportValidity();
            }
          }}
        />
      )}
      {hint && (
        <p id={`${id}-hint`} className="commercial-authoring__hint">
          {hint}
        </p>
      )}
      {fieldError && (
        <p id={`${id}-error`} className="commercial-authoring__field-error">
          {fieldError}
        </p>
      )}
    </div>
  );
};

function toInputValue(field: AuthoringFieldSpec, value: unknown, zone: FeeTimeZone): string {
  if (field.type === 'date-time')
    return instantToFeeWallTime(typeof value === 'string' ? value : null, zone);
  if (field.type === 'number' && typeof value === 'number') return integerInput(value);
  return typeof value === 'string' ? value : '';
}

function seedValues(
  domain: AuthoringDomain,
  mode: 'create' | 'modify',
  record?: Record<string, unknown> | null,
): Record<string, unknown> {
  if (domain === 'commissions') return commissionDraft(mode === 'modify' ? record : null);
  if (domain === 'fees') return feeDraft(mode === 'modify' ? record : null);
  // Rewards open in operator units: percent text and currency amounts, converted back exactly on
  // save. A stored rule therefore re-opens with the same integers it was saved with.
  if (domain === 'rewards') return rewardDraft(mode === 'modify' ? record : null);
  if (mode === 'create' || !record) return { isActive: true };
  const values: Record<string, unknown> = {};
  for (const field of AUTHORING_FIELDS[domain]) {
    const current = record[field.key];
    if (current !== undefined && current !== null) values[field.key] = current;
  }
  values.isActive = record.isActive === true;
  return values;
}

function messageOf(error: unknown): string {
  if (error && typeof error === 'object') {
    const status = 'status' in error ? (error as { status?: number }).status : undefined;
    const message = 'message' in error ? String((error as { message?: unknown }).message) : '';
    if (status === 401)
      return 'Your session expired or is not authorized. Sign in again; nothing was submitted.';
    if (status === 403)
      return message || 'The API refused this action for your session. Nothing was submitted.';
    if (status === 409)
      return `${message || 'Conflict'} — the record changed since it was loaded. Reload before retrying.`;
    if (status === 503)
      return `${message || 'Service unavailable'} — the governed action is not registered on this deployment.`;
    if (message) return message;
  }
  return error instanceof Error ? error.message : 'The request failed.';
}
