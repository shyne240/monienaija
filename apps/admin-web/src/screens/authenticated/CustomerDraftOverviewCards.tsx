import React, { useEffect, useRef, useState } from 'react';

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

function isRecordArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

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

  const [profile, setProfile] = useState<Safe<ProfileRead> | null>(null);
  const [addresses, setAddresses] = useState<Safe<unknown[] | null> | null>(null);
  const [contacts, setContacts] = useState<Safe<unknown[] | null> | null>(null);
  const [identity, setIdentity] = useState<Safe<unknown[] | null> | null>(null);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (customer.status !== 'DRAFT' || !canView) {
      setProfile(null);
      setAddresses(null);
      setContacts(null);
      setIdentity(null);
      return;
    }
    const id = encodeURIComponent(customer.id);
    let active = true;
    Promise.all([
      safeGet<ProfileRead>(`/customers/${id}/profile`),
      canViewAddress ? safeGet<unknown>(`/customers/${id}/addresses`) : Promise.resolve(null),
      canViewContacts
        ? safeGet<unknown>(`/customers/${id}/contact-methods`)
        : Promise.resolve(null),
      canViewIdentity
        ? safeGet<unknown>(`/customers/${id}/identity-documents`)
        : Promise.resolve(null),
    ]).then(([profileResult, addressResult, contactResult, identityResult]) => {
      if (!active || !mounted.current) return;
      setProfile(profileResult);
      setAddresses(
        addressResult
          ? {
              value: isRecordArray(addressResult.value) ? addressResult.value : null,
              status: addressResult.status,
            }
          : null,
      );
      setContacts(
        contactResult
          ? {
              value: isRecordArray(contactResult.value) ? contactResult.value : null,
              status: contactResult.status,
            }
          : null,
      );
      setIdentity(
        identityResult
          ? {
              value: isRecordArray(identityResult.value) ? identityResult.value : null,
              status: identityResult.status,
            }
          : null,
      );
    });
    return () => {
      active = false;
    };
  }, [customer.id, customer.status, canView, canViewAddress, canViewContacts, canViewIdentity]);

  if (customer.status !== 'DRAFT') return null;

  const profileName = profile?.value?.displayName?.trim() || profile?.value?.legalName?.trim() || '';
  const customerName = customer.displayName?.trim() || customer.legalName?.trim() || '';
  const addressList = (addresses?.value ?? []) as AddressRead[];
  const contactList = (contacts?.value ?? []) as ContactRead[];
  const identityList = (identity?.value ?? []) as IdentityRead[];
  const hasPrimaryContact = contactList.length > 0 || phoneVerified !== null;

  const profileStatus = !canView
    ? 'Restricted for this role'
    : profile?.status === 404
      ? 'Not recorded'
      : profile?.value
        ? profileName || customerName
          ? 'Saved'
          : 'Not saved'
        : 'Unavailable';

  const phoneOwnership = !canView
    ? 'Restricted for this role'
    : phoneVerified === true
      ? 'Verified'
      : phoneVerified === false
        ? 'Not verified'
        : hasPrimaryContact
          ? 'Not verified'
          : 'Not recorded';

  const addressStatus = !canViewAddress
    ? 'Restricted for this role'
    : addresses === null
      ? 'Unavailable'
      : addresses.value === null
        ? 'Unavailable'
        : addressList.length > 0
          ? 'Saved as data only'
          : 'Not recorded';

  const identityStatus = !canViewIdentity
    ? 'Restricted for this role'
    : identity === null
      ? 'Unavailable'
      : identity.value === null
        ? 'Unavailable'
        : identityList.length > 0
          ? `${identityList.length} document metadat${identityList.length === 1 ? 'a' : 'a'} · not proof of verification`
          : 'Not recorded';

  const displayName = profileName || customerName || 'Name not recorded';

  const walletCopy =
    walletCount === null ? 'Unavailable' : walletCount > 0 ? `${walletCount} wallet${walletCount === 1 ? '' : 's'}` : 'Not created / not returned';
  const balanceCopy = 'Unavailable';
  const eligibilityCopy =
    eligibilityStatus !== null && eligibilityStatus.trim()
      ? eligibilityStatus
      : operatingRefusal
        ? 'Restricted'
        : 'No financial approval';

  return (
    <>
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
