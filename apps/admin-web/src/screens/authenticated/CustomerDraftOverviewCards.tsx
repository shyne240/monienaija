import React, { useEffect, useRef, useState } from 'react';

import { ErrorState, LoadingState } from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import type { DirectoryCustomer } from './Customer360Workspace';

/**
 * Approved frame C22 — Customer 360° · saved draft.
 *
 * A DRAFT customer gets the frame's own overview cards: a **Saved profile** card that says what is
 * actually stored (profile, address as data only, phone ownership, identity metadata), a
 * **Wallet & operating decision** aside that states no wallet / no balance / no financial approval
 * and the amber "No automatic activation" note, and an **Activity** card that says there is no
 * recorded financial activity rather than inheriting an Active customer's transactions.
 *
 * Every value comes from the existing, individually scoped read endpoints — nothing is inferred
 * from the DRAFT status alone, and an unavailable read is reported as unavailable, never as zero.
 */

interface ProfileRead {
  displayName?: string | null;
  legalName?: string | null;
}

interface AddressRead {
  id?: string;
  isPrimary?: boolean;
}

interface ContactRead {
  id?: string;
  type?: string;
  isPrimary?: boolean;
  verifiedAt?: string | null;
}

interface IdentityRead {
  id?: string;
  maskedDocumentNumber?: string;
  type?: string;
}

interface Safe<T> {
  value: T | null;
  status?: number;
}

async function safeGet<T>(path: string): Promise<Safe<T>> {
  try {
    return { value: await ApiClient.get<T>(path) };
  } catch (error) {
    return {
      value: null,
      status:
        error && typeof error === 'object' && 'status' in error
          ? Number((error as { status?: unknown }).status)
          : undefined,
    };
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRow(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A list read is verified only when every row is an object with a unique non-empty id and the
 * typed fields this card reads. A malformed row must never count as a saved address, contact or
 * identity document.
 */
function verifiedRows<T extends { id?: string }>(
  value: unknown,
  check: (row: Record<string, unknown>) => boolean,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const row of value) {
    if (!isRow(row) || !text(row.id) || ids.has(text(row.id)) || !check(row)) return null;
    ids.add(text(row.id));
  }
  return value as T[];
}

const optionalBoolean = (value: unknown) => value === undefined || typeof value === 'boolean';
const optionalText = (value: unknown) =>
  value === undefined || value === null || typeof value === 'string';

export interface CustomerDraftOverviewCardsProps {
  customer: DirectoryCustomer;
  /** Primary phone verified per the existing phone-verification read; null when unavailable. */
  phoneVerified: boolean | null;
  /** Wallet summary rows already read by the workspace; null when the read is unavailable. */
  walletCount: number | null;
  /** Recorded eligibility decision, or null when none is recorded / unavailable. */
  eligibilityStatus: string | null;
  /** True when a restriction or lifecycle state refuses the customer without a decision row. */
  operatingRefusal: boolean;
  /**
   * The outcome of the workspace's transaction read. "No recorded financial activity" is shown
   * ONLY for a successful authoritative empty read (`empty`); a loading, restricted, failed or
   * unavailable read is reported as such and never implies there is no activity.
   */
  transactionRead:
    | { state: 'loading' }
    | { state: 'restricted' }
    | { state: 'failed' }
    | { state: 'unavailable' }
    | { state: 'empty' }
    | { state: 'nonEmpty'; rowCount: number; total: number | null };
  /** Continue the saved registration in the Personal information & contact tab. */
  onContinueContact: () => void;
}

export const CustomerDraftOverviewCards: React.FC<CustomerDraftOverviewCardsProps> = ({
  customer,
  phoneVerified,
  walletCount,
  eligibilityStatus,
  operatingRefusal,
  transactionRead,
  onContinueContact,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canView = scopes.includes('customer.view');
  const canViewAddress = scopes.includes('customer.view_address');
  const canViewContacts = scopes.includes('customer.view_contact_methods');
  const canViewIdentity = scopes.includes('customer.view_identity_documents');

  const [reloadNonce, setReloadNonce] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    profile: Safe<ProfileRead>;
    addresses: Safe<AddressRead[] | null> | null;
    contacts: Safe<ContactRead[] | null> | null;
    identity: Safe<IdentityRead[] | null> | null;
  } | null>(null);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const customerId = text(customer.id);
  const readKey = [
    customerId,
    customer.status,
    canView,
    canViewAddress,
    canViewContacts,
    canViewIdentity,
    reloadNonce,
  ].join('|');

  useEffect(() => {
    if (customer.status !== 'DRAFT' || !canView || !customerId) return;
    const id = encodeURIComponent(customerId);
    let active = true;
    Promise.all([
      safeGet<unknown>(`/customers/${id}/profile`),
      canViewAddress ? safeGet<unknown>(`/customers/${id}/addresses`) : Promise.resolve(null),
      canViewContacts
        ? safeGet<unknown>(`/customers/${id}/contact-methods`)
        : Promise.resolve(null),
      canViewIdentity
        ? safeGet<unknown>(`/customers/${id}/identity-documents`)
        : Promise.resolve(null),
    ]).then(([profileResult, addressResult, contactResult, identityResult]) => {
      if (!active || !mounted.current) return;
      const profileValue = profileResult.value;
      const profileVerified =
        isRow(profileValue) &&
        optionalText(profileValue.displayName) &&
        optionalText(profileValue.legalName)
          ? (profileValue as ProfileRead)
          : null;
      const addressRows = addressResult
        ? verifiedRows<AddressRead>(addressResult.value, (row) => optionalBoolean(row.isPrimary))
        : null;
      const contactRows = contactResult
        ? verifiedRows<ContactRead>(
            contactResult.value,
            (row) =>
              optionalBoolean(row.isPrimary) &&
              optionalText(row.type) &&
              (row.verifiedAt === undefined ||
                row.verifiedAt === null ||
                (typeof row.verifiedAt === 'string' &&
                  Number.isFinite(Date.parse(row.verifiedAt)))),
          )
        : null;
      const identityRows = identityResult
        ? verifiedRows<IdentityRead>(
            identityResult.value,
            (row) => optionalText(row.maskedDocumentNumber) && optionalText(row.type),
          )
        : null;
      const primaryCount = (rows: Array<{ isPrimary?: boolean }> | null) =>
        rows?.filter((row) => row.isPrimary).length ?? 0;
      setResult({
        key: readKey,
        profile: { value: profileVerified, status: profileResult.status },
        addresses: addressResult
          ? {
              value: primaryCount(addressRows) > 1 ? null : addressRows,
              status: addressResult.status,
            }
          : null,
        contacts: contactResult
          ? {
              value: contactRows,
              status: contactResult.status,
            }
          : null,
        identity: identityResult ? { value: identityRows, status: identityResult.status } : null,
      });
    });
    return () => {
      active = false;
    };
  }, [
    customerId,
    customer.status,
    canView,
    canViewAddress,
    canViewContacts,
    canViewIdentity,
    readKey,
  ]);

  if (customer.status !== 'DRAFT') return null;

  const current = result?.key === readKey ? result : null;
  const loading = canView && Boolean(customerId) && current === null;
  const profile = current?.profile ?? null;
  const addresses = current?.addresses ?? null;
  const contacts = current?.contacts ?? null;
  const identity = current?.identity ?? null;

  const profileName = text(profile?.value?.displayName) || text(profile?.value?.legalName);
  const customerName = text(customer.displayName) || text(customer.legalName);
  const addressList = addresses?.value ?? null;
  const contactList = contacts?.value ?? null;
  const identityList = identity?.value ?? null;
  const hasPhoneContact =
    contactList?.some((contact) => text(contact.type).toUpperCase().startsWith('PHONE')) ?? false;
  const readFailed =
    Boolean(customerId) &&
    current !== null &&
    ((profile !== null && profile.value === null && profile.status !== 404) ||
      (canViewAddress && addresses?.value === null) ||
      (canViewContacts && contacts?.value === null) ||
      (canViewIdentity && identity?.value === null));

  const profileStatus = !canView
    ? 'Restricted for this role (customer.view)'
    : !customerId
      ? 'Could not be verified'
      : loading
        ? 'Loading…'
        : profile?.status === 404
          ? 'Not recorded'
          : profile?.value
            ? profileName
              ? 'Saved'
              : 'Saved — name not recorded'
            : 'Could not be verified';

  const phoneOwnership = !canView
    ? 'Restricted for this role (customer.view)'
    : phoneVerified === true
      ? 'Verified'
      : phoneVerified === false
        ? 'Not verified'
        : loading
          ? 'Loading…'
          : !canViewContacts
            ? 'Restricted for this role (customer.view_contact_methods)'
            : contactList === null
              ? 'Could not be verified'
              : hasPhoneContact
                ? 'Not verified'
                : 'Not recorded';

  const addressStatus = !canViewAddress
    ? 'Restricted for this role (customer.view_address)'
    : loading
      ? 'Loading…'
      : addressList === null
        ? 'Could not be verified'
        : addressList.length > 0
          ? 'Saved as data only'
          : 'Not recorded';

  const identityStatus = !canViewIdentity
    ? 'Restricted for this role (customer.view_identity_documents)'
    : loading
      ? 'Loading…'
      : identityList === null
        ? 'Could not be verified'
        : identityList.length > 0
          ? `${identityList.length} document metadata item${identityList.length === 1 ? '' : 's'} · not proof of verification`
          : 'Not recorded';

  const displayName = profileName || customerName || 'Name not recorded';

  const walletCopy =
    walletCount === null ||
    typeof walletCount !== 'number' ||
    !Number.isInteger(walletCount) ||
    walletCount < 0
      ? 'Unavailable'
      : walletCount > 0
        ? `${walletCount} wallet${walletCount === 1 ? '' : 's'}`
        : 'Not created / not returned';
  const balanceCopy = 'Unavailable';
  const eligibilityCopy =
    eligibilityStatus !== null && typeof eligibilityStatus !== 'string'
      ? 'Unavailable'
      : text(eligibilityStatus)
        ? text(eligibilityStatus)
        : operatingRefusal
          ? 'Restricted'
          : 'No financial approval';

  const transactionVerified =
    transactionRead.state === 'nonEmpty'
      ? Number.isInteger(transactionRead.rowCount) &&
        transactionRead.rowCount > 0 &&
        (transactionRead.total === null ||
          (Number.isInteger(transactionRead.total) &&
            transactionRead.total >= transactionRead.rowCount))
      : ['loading', 'restricted', 'failed', 'unavailable', 'empty'].includes(transactionRead.state);

  return (
    <>
      {loading ? <LoadingState label="Loading the saved draft…" rows={2} /> : null}
      {!customerId ? (
        <ErrorState description="The saved draft record could not be verified, so its saved profile is not shown." />
      ) : readFailed ? (
        <ErrorState
          description="Part of the saved draft could not be verified. Unverified sections are not shown as saved or empty."
          onRetry={() => setReloadNonce((nonce) => nonce + 1)}
          retryLabel="Reload saved draft"
        />
      ) : null}
      <div className="cm-overview-grid cm-draft-overview-grid">
        <article className="cm-card cm-card-wide" aria-label="Saved profile">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">SAVED DRAFT</p>
              <h2>Saved profile</h2>
            </div>
            <span className="cm-status cm-status-draft">Draft</span>
          </div>
          <dl className="cm-detail-grid cm-draft-saved-grid">
            <div>
              <dt>Customer</dt>
              <dd>{displayName}</dd>
            </div>
            <div>
              <dt>Profile</dt>
              <dd>{profileStatus}</dd>
            </div>
            <div>
              <dt>Address</dt>
              <dd>{addressStatus}</dd>
            </div>
            <div>
              <dt>Phone ownership</dt>
              <dd>{phoneOwnership}</dd>
            </div>
            <div>
              <dt>Identity metadata</dt>
              <dd>{identityStatus}</dd>
            </div>
          </dl>
          <div className="cm-actions-row cm-draft-saved-actions">
            <span className="cm-muted">
              Saved draft — continuing does not imply activation or financial eligibility.
            </span>
            <button
              type="button"
              className="cm-button cm-button-secondary"
              onClick={onContinueContact}
            >
              Continue contact step
            </button>
          </div>
        </article>

        <aside className="cm-card cm-draft-wallet-aside" aria-label="Wallet & operating decision">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">DRAFT CONTEXT</p>
              <h2>Wallet &amp; operating decision</h2>
            </div>
          </div>
          <dl className="cm-detail-grid">
            <div>
              <dt>Wallet</dt>
              <dd>{walletCopy}</dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd>{balanceCopy}</dd>
            </div>
            <div>
              <dt>Eligibility</dt>
              <dd>{eligibilityCopy}</dd>
            </div>
          </dl>
          <p className="cm-draft-activation-note" role="note" aria-label="No automatic activation">
            <strong>No automatic activation</strong>
            Complete the real registration, assessment and eligibility steps before operational
            access.
          </p>
        </aside>
      </div>

      <div className="cm-overview-grid">
        <article className="cm-card cm-card-wide" aria-label="Activity">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">ACTIVITY</p>
              <h2>Activity</h2>
            </div>
          </div>
          {transactionRead.state === 'loading' ? (
            <p className="cm-muted" role="status">
              Checking recorded activity…
            </p>
          ) : transactionRead.state === 'restricted' ? (
            <p className="cm-muted">
              Transaction history is restricted to authorized transaction viewers. This is not a
              statement that the draft has no activity.
            </p>
          ) : transactionRead.state === 'failed' ? (
            <p className="cm-muted" role="alert">
              Transaction activity could not be read for this draft. An unavailable read does not
              mean there is no activity.
            </p>
          ) : transactionRead.state === 'unavailable' ? (
            <p className="cm-muted" role="status">
              Transaction activity is unavailable for this draft. An unavailable read does not mean
              there is no activity.
            </p>
          ) : !transactionVerified ? (
            <p className="cm-muted" role="alert">
              Transaction activity could not be verified for this draft. An unverified read does not
              mean there is no activity.
            </p>
          ) : transactionRead.state === 'nonEmpty' ? (
            <p className="cm-supporting-text">
              {' '}
              {transactionRead.total !== null
                ? `${transactionRead.total} recorded transaction${transactionRead.total === 1 ? '' : 's'}`
                : `${transactionRead.rowCount} transaction row${transactionRead.rowCount === 1 ? '' : 's'} returned`}{' '}
              exist for this record. Open the Activity tab to review them.
            </p>
          ) : (
            <p className="cm-policy-note" role="note" aria-label="No recorded financial activity">
              <strong>No recorded financial activity</strong>
              The transaction read completed and returned no transactions for this draft. A saved
              draft does not inherit a later Active customer&apos;s transactions.
            </p>
          )}
        </article>
      </div>
    </>
  );
};
