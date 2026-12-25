import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { movementTone, plainWords } from '../../utils/plain-words';
import { ApiClient } from '../../services/api-client';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import { formatFinancialAmount } from '../../utils/financial-display';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import { useAuthStore } from '../../store/auth-store';
import { CustomerPersonalInformationPanel } from './CustomerPersonalInformationPanel';
import { CustomerDraftOverviewCards } from './CustomerDraftOverviewCards';
import { CustomerMobileOverview } from './CustomerMobileOverview';
import { CustomerProofOfAddressPanel } from './CustomerProofOfAddressPanel';
import { CustomerInstitutionPanel } from './CustomerInstitutionPanel';
import { CustomerAllowancePanel } from './CustomerAllowancePanel';
import { CustomerTier3ReadinessPanel } from './CustomerTier3ReadinessPanel';
import {
  CONFIGURATION_REVIEW_REMEDY,
  CustomerRegistrationReviewPanel,
  deriveStaffActivationReadiness,
  gateReason,
  transactionAccess,
} from './CustomerRegistrationReviewPanel';
import type { RegistrationReview } from './CustomerRegistrationReviewPanel';
import { CustomerClassAssignmentPanel } from '../../components/CustomerClassAssignmentPanel';
import { CustomerConfigurationRecoveryPanel } from '../../components/CustomerConfigurationRecoveryPanel';
import { maskWalletIdentifier } from './customer-masking';
import { WalletStatementPanel } from './WalletStatementPanel';
import { maskContactValue, maskCustomerReference } from './customer-masking';

export interface DirectoryCustomer {
  id: string;
  reference: string;
  type: string;
  status: string;
  kycLevel: string;
  kycStatus: string;
  createdAt: string | Date;
  displayName?: string | null;
  legalName?: string | null;
  primaryContact?: {
    type: string;
    maskedValue: string;
    isVerified: boolean;
  } | null;
}

interface Customer360WorkspaceProps {
  customer: DirectoryCustomer;
  onBack: () => void;
  onCustomerUpdated: (customer: DirectoryCustomer) => void;
  onNavigate?: (view: string, customerId: string) => void;
  /** C08 — opens the institution workspace (Customer enrolments tab) for an enrolment's institution. */
  onOpenInstitutionWorkspace?: (institutionId: string) => void;
  onCustomerGuardChange?: (guarded: boolean, busy: boolean) => void;
}

interface PhoneVerificationSummary {
  customerId: string;
  customerStatus: string;
  phones: Array<{ isPrimary: boolean; maskedValue: string; verifiedAt: string | null }>;
  activationGate: { verifiedPrimaryPhone: boolean };
}

interface WalletSummary {
  id: string;
  customerId: string;
  currency: string;
  status: string;
}

interface WalletBalance {
  walletId: string;
  customerId: string;
  currency: string;
  status: string;
  balanceMinor: string;
}

interface TransactionSummary {
  id: string;
  type: string;
  status: string;
  amountMinor: string;
  currency: string;
  direction: string;
  createdAt: string | Date;
  reference?: string | null;
  narration?: string | null;
  counterparty?: unknown;
}

function transactionReference(transaction: TransactionSummary): string {
  if (typeof transaction.reference === 'string' && transaction.reference.trim()) {
    return transaction.reference.trim();
  }
  return 'Reference not recorded';
}

interface TransactionList {
  items: TransactionSummary[];
  pagination?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    hasNextPage?: boolean;
  };
}

interface ReadinessSummary {
  status: 'READY' | 'NOT_READY';
  onboardingStatus: string | null;
  missing: string[];
}

/**
 * `GET /customers/:id/operating-status` — the governance projection, not the admission gate.
 *
 * It answers the same question as the eligibility read (is there a recorded decision?) but also
 * names the refusal states (FROZEN, BLACKLISTED, SUSPENDED, …). Reading it lets this card tell
 * "no decision recorded" apart from "decision recorded and it refuses the customer".
 */
interface OperatingStatusSummary {
  customerId: string;
  status: string;
  canOperate: boolean;
  eligibilityStatus: string | null;
  decisionRecorded?: boolean;
}

interface EligibilitySummary {
  status: string | null;
  statusChangedAt: string | Date | null;
  /**
   * Whether an operator has actually recorded a decision. The read now answers 200 with
   * `status: null` for the (normal) customer who has none, so "no decision recorded" is a state
   * we can name instead of reporting a failed read.
   */
  decisionRecorded?: boolean;
}

interface SafeResult<T> {
  value: T | null;
  status?: number;
}

interface OverviewData {
  customerId: string;
  phone: SafeResult<PhoneVerificationSummary>;
  readiness: SafeResult<ReadinessSummary>;
  eligibility: SafeResult<EligibilitySummary>;
  operatingStatus: SafeResult<OperatingStatusSummary>;
  /** Active restriction types, or null when the read is unavailable (never an empty list by default). */
  activeRestrictions: string[] | null;
  transactions: SafeResult<TransactionList>;
  wallets: SafeResult<{ data: Array<Omit<WalletSummary, 'balanceMinor'>> }>;
  balances: Record<string, SafeResult<WalletBalance>>;
  /** `GET /internal/customers/:id/registration-review`; null when unavailable or restricted. */
  registrationReview: RegistrationReview | null;
}

const CUSTOMER_STATUSES: Record<string, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  CLOSED: 'Closed',
};

/**
 * The customer's recorded name, or `null` when there is none.
 *
 * "Name not recorded" used to be returned from here, which put that sentence where a NAME belongs:
 * the page title, the activation confirmation and the directory row all read as though the customer
 * were called that. Absence is now signalled by `null` and every surface decides how to identify the
 * customer without one.
 */
function recordedName(customer: DirectoryCustomer): string | null {
  return customer.displayName?.trim() || customer.legalName?.trim() || null;
}

/**
 * How staff identify a customer who has no recorded name: by the reference they already use to find
 * them (search by "Name, reference or authorized contact", rows show it, the profile shows it).
 * Masked exactly like everywhere else so the full value never appears in a heading.
 */
function identifyWhenUnnamed(customer: DirectoryCustomer): string {
  const reference = maskCustomerReference(customer.reference);
  return reference ? `Customer ${reference}` : 'Customer reference unavailable';
}

function formatDate(value: string | Date | null | undefined): string {
  if (!value) return 'Not recorded';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not recorded'
    : new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(date);
}

function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return 'Not recorded';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not recorded'
    : new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatMinorAmount(amountMinor: string | number, currency: string): string {
  // Unsafe numeric payloads have already lost precision and cannot be displayed as exact.
  if (typeof amountMinor === 'number' && !Number.isSafeInteger(amountMinor))
    return 'Amount unavailable';
  const value = String(amountMinor);
  if (!/^-?\d+$/.test(value) || !currency) return 'Amount unavailable';
  return formatFinancialAmount(value, currency);
}

// Reject a malformed or cross-customer list before making dependent balance requests.
// An unavailable list is not an empty list.
function validateWallets(value: unknown, customerId: string): { data: WalletSummary[] } | null {
  if (!value || typeof value !== 'object') return null;
  const page = value as { data?: unknown; total?: unknown };
  if (
    !Array.isArray(page.data) ||
    !Number.isSafeInteger(page.total) ||
    page.total !== page.data.length
  )
    return null;
  const ids = new Set<string>();
  const data: WalletSummary[] = [];
  for (const item of page.data) {
    if (!item || typeof item !== 'object') return null;
    const w = item as Record<string, unknown>;
    if (
      typeof w.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(w.id) ||
      ids.has(w.id.toLowerCase()) ||
      w.customerId !== customerId ||
      typeof w.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(w.currency) ||
      typeof w.status !== 'string' ||
      !['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(w.status)
    )
      return null;
    ids.add(w.id.toLowerCase());
    data.push({ id: w.id, customerId, currency: w.currency, status: w.status });
  }
  return { data };
}

function validateBalance(value: unknown, wallet: WalletSummary): WalletBalance | null {
  if (!value || typeof value !== 'object') return null;
  const b = value as Record<string, unknown>;
  // Status may change independently between the two reads.
  if (
    b.walletId !== wallet.id ||
    b.customerId !== wallet.customerId ||
    b.currency !== wallet.currency ||
    typeof b.status !== 'string' ||
    !['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(b.status) ||
    typeof b.balanceMinor !== 'string' ||
    !/^-?\d+$/.test(b.balanceMinor)
  )
    return null;
  return {
    walletId: wallet.id,
    customerId: wallet.customerId,
    currency: wallet.currency,
    status: b.status,
    balanceMinor: b.balanceMinor,
  };
}

// C07/C09 read boundaries: activity, phone-verification and restriction
// reads are verified before they are shown as recorded state. Pagination
// and identity fields may be omitted by supported reads, but a present
// field must echo the request; malformed reads stay unavailable.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function isNonBlankText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
}
function isToken(value: unknown): value is string {
  return isNonBlankText(value) && value === value.trim() && !/\s/.test(value);
}
function isVerifiedDateValue(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/.exec(
      value,
    );
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    Number.isFinite(Date.parse(value))
  );
}

export function validCustomerTransactionList(value: unknown): boolean {
  if (!isPlainRecord(value) || !Array.isArray(value.items)) return false;
  const items = value.items as unknown[];
  if (items.length > 5 || !items.every(isPlainRecord)) return false;
  const records = items as Array<Record<string, unknown>>;
  if (new Set(records.map((record) => record.id)).size !== records.length) return false;
  const pagination = value.pagination;
  if (pagination != null) {
    if (!isPlainRecord(pagination)) return false;
    const { page, limit, total, totalPages, hasNextPage } = pagination;
    if (page !== undefined && page !== 1) return false;
    if (limit !== undefined && limit !== 5) return false;
    if (total !== undefined && (!Number.isSafeInteger(total) || (total as number) < records.length))
      return false;
    if (
      totalPages !== undefined &&
      (!Number.isSafeInteger(totalPages) ||
        (totalPages as number) < 0 ||
        (total !== undefined &&
          ((total === 0 && ![0, 1].includes(totalPages as number)) ||
            ((total as number) > 0 && (totalPages as number) < 1))))
    )
      return false;
    if (hasNextPage !== undefined && typeof hasNextPage !== 'boolean') return false;
    if (
      typeof hasNextPage === 'boolean' &&
      total !== undefined &&
      hasNextPage !== (total as number) > records.length &&
      records.length === 5
    )
      return false;
    if (
      typeof hasNextPage === 'boolean' &&
      totalPages !== undefined &&
      hasNextPage !== (totalPages as number) > 1
    )
      return false;
  }
  return records.every(
    (record) =>
      isToken(record.id) &&
      isToken(record.type) &&
      isToken(record.status) &&
      ((typeof record.amountMinor === 'string' && /^-?\d+$/.test(record.amountMinor)) ||
        Number.isSafeInteger(record.amountMinor)) &&
      typeof record.currency === 'string' &&
      /^[A-Z]{3}$/.test(record.currency) &&
      isToken(record.direction) &&
      isVerifiedDateValue(record.createdAt) &&
      (record.reference == null || isNonBlankText(record.reference)) &&
      (record.narration == null || typeof record.narration === 'string'),
  );
}

export function validCustomerPhoneVerification(value: unknown, customerId: string): boolean {
  if (!isPlainRecord(value)) return false;
  if ('customerId' in value && value.customerId !== customerId) return false;
  if (value.customerStatus !== undefined && !isToken(value.customerStatus)) return false;
  if (!Array.isArray(value.phones) || !value.phones.every(isPlainRecord)) return false;
  const phones = value.phones as Array<Record<string, unknown>>;
  return Boolean(
    isPlainRecord(value.activationGate) &&
      typeof value.activationGate.verifiedPrimaryPhone === 'boolean' &&
      phones.filter((phone) => phone.isPrimary === true).length <= 1 &&
      phones.every(
        (phone) =>
          typeof phone.isPrimary === 'boolean' &&
          isNonBlankText(phone.maskedValue) &&
          (phone.verifiedAt == null || isVerifiedDateValue(phone.verifiedAt)),
      ),
  );
}

export function validCustomerActiveRestrictions(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every(isPlainRecord)) return null;
  const records = value as Array<Record<string, unknown>>;
  if (
    new Set(records.map((record) => record.id)).size !== records.length ||
    !records.every(
      (record) =>
        isToken(record.id) && isToken(record.type) && typeof record.isActive === 'boolean',
    )
  )
    return null;
  const active = records
    .filter((record) => record.isActive === true)
    .map((record) => record.type as string);
  return new Set(active).size === active.length ? active : null;
}

function isSingleToken(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value !== '' && !/\s/.test(value);
}

function isVerifiedTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(
      value,
    ) &&
    !Number.isNaN(Date.parse(value))
  );
}

const LIFECYCLE_STATUSES = ['DRAFT', 'ACTIVE', 'SUSPENDED', 'CLOSED'];

/**
 * C17 — the exact lifecycle transitions this workspace may offer or confirm, with the grant each
 * one needs. The review dialog and the confirm handler share this check, so a stale dialog (the
 * customer's status moved, or the session is read-only) can never PATCH a transition the screen
 * would no longer offer.
 */
export function lifecycleTransitionAllowed(
  currentStatus: string,
  nextStatus: string,
  scopes: readonly string[],
  readOnlyPrincipal: boolean,
): boolean {
  if (readOnlyPrincipal || currentStatus === nextStatus) return false;
  if (nextStatus === 'ACTIVE')
    return (
      (currentStatus === 'DRAFT' || currentStatus === 'SUSPENDED') &&
      scopes.includes('customer.activate')
    );
  if (nextStatus === 'SUSPENDED')
    return currentStatus === 'ACTIVE' && scopes.includes('customer.suspend');
  if (nextStatus === 'CLOSED')
    return LIFECYCLE_STATUSES.includes(currentStatus) && scopes.includes('customer.close');
  return false;
}

/**
 * C18/C19/C20/C21 — a lifecycle receipt or reopened record is only verified state when every
 * field the header and recorded-change panel render is present and well-formed for THIS
 * customer. A receipt carrying only id+status must not overwrite the verified record, and a
 * malformed reopened record must not read as "confirmed".
 */
export function validDirectoryCustomer(
  value: unknown,
  customerId: string,
): DirectoryCustomer | null {
  if (!isPlainRecord(value)) return null;
  if (value.id !== customerId) return null;
  if (!isNonBlankText(value.reference)) return null;
  if (value.type !== 'INDIVIDUAL' && value.type !== 'BUSINESS') return null;
  if (!LIFECYCLE_STATUSES.includes(value.status as string)) return null;
  if (!isSingleToken(value.kycLevel) || !isSingleToken(value.kycStatus)) return null;
  const createdAtOk =
    isVerifiedTimestamp(value.createdAt) ||
    (value.createdAt instanceof Date && !Number.isNaN(value.createdAt.getTime()));
  if (!createdAtOk) return null;
  for (const name of [value.displayName, value.legalName]) {
    if (name !== undefined && name !== null && !isNonBlankText(name)) return null;
  }
  if (value.primaryContact !== undefined && value.primaryContact !== null) {
    const contact = value.primaryContact;
    if (
      !isPlainRecord(contact) ||
      !isSingleToken(contact.type) ||
      !isNonBlankText(contact.maskedValue) ||
      typeof contact.isVerified !== 'boolean'
    )
      return null;
  }
  return value as unknown as DirectoryCustomer;
}

/** C18/C19 actor label: only a well-formed recorded role may name the actor. */
export function recordedChangeActor(roles: unknown): string {
  const role = Array.isArray(roles) ? roles[0] : undefined;
  return isSingleToken(role)
    ? `${role.replace(/_/g, ' ').toLowerCase()} (authenticated operator)`
    : 'Authenticated operator';
}

/**
 * C20/C21 overview read boundaries. Each read is verified before the reopened Overview renders
 * it; an unverified read is unavailable, never a guessed fact about this customer.
 */
export function validPhoneVerification(
  value: unknown,
  customerId: string,
): PhoneVerificationSummary | null {
  if (!isPlainRecord(value) || value.customerId !== customerId) return null;
  if (
    value.customerStatus !== undefined &&
    !LIFECYCLE_STATUSES.includes(value.customerStatus as string)
  )
    return null;
  if (!Array.isArray(value.phones)) return null;
  if (
    !isPlainRecord(value.activationGate) ||
    typeof value.activationGate.verifiedPrimaryPhone !== 'boolean'
  )
    return null;
  let primaries = 0;
  let verifiedPrimary = false;
  for (const phone of value.phones) {
    if (!isPlainRecord(phone)) return null;
    if (typeof phone.isPrimary !== 'boolean' || !isNonBlankText(phone.maskedValue)) return null;
    if (phone.verifiedAt !== null && !isVerifiedTimestamp(phone.verifiedAt)) return null;
    if (phone.isPrimary) {
      primaries += 1;
      if (phone.verifiedAt !== null) verifiedPrimary = true;
    }
  }
  if (primaries > 1) return null;
  // The gate may not claim a verified primary phone the same payload does not carry.
  if (value.activationGate.verifiedPrimaryPhone && !verifiedPrimary) return null;
  return value as unknown as PhoneVerificationSummary;
}

export function validReadiness(value: unknown): ReadinessSummary | null {
  if (!isPlainRecord(value)) return null;
  if (value.status !== 'READY' && value.status !== 'NOT_READY') return null;
  if (
    value.onboardingStatus !== undefined &&
    value.onboardingStatus !== null &&
    !isSingleToken(value.onboardingStatus)
  )
    return null;
  if (!Array.isArray(value.missing)) return null;
  const missing = new Set<string>();
  for (const item of value.missing) {
    if (!isSingleToken(item) || missing.has(item)) return null;
    missing.add(item);
  }
  if (value.status === 'READY' && missing.size > 0) return null;
  return value as unknown as ReadinessSummary;
}

export function validEligibility(value: unknown): EligibilitySummary | null {
  if (!isPlainRecord(value)) return null;
  if (value.status !== null && !isSingleToken(value.status)) return null;
  if (
    value.statusChangedAt !== null &&
    value.statusChangedAt !== undefined &&
    !isVerifiedTimestamp(value.statusChangedAt) &&
    !(value.statusChangedAt instanceof Date && !Number.isNaN(value.statusChangedAt.getTime()))
  )
    return null;
  if (value.decisionRecorded !== undefined && typeof value.decisionRecorded !== 'boolean')
    return null;
  // "No decision recorded" and a recorded status cannot both be true of one payload.
  if (value.decisionRecorded === false && value.status !== null) return null;
  if (value.decisionRecorded === true && value.status === null) return null;
  return value as unknown as EligibilitySummary;
}

export function validOperatingStatus(
  value: unknown,
  customerId: string,
): OperatingStatusSummary | null {
  if (!isPlainRecord(value) || value.customerId !== customerId) return null;
  if (!isSingleToken(value.status) || typeof value.canOperate !== 'boolean') return null;
  if (value.eligibilityStatus !== null && !isSingleToken(value.eligibilityStatus)) return null;
  if (value.decisionRecorded !== undefined && typeof value.decisionRecorded !== 'boolean')
    return null;
  if (value.status === 'NO_DECISION_RECORDED' && value.decisionRecorded === true) return null;
  return value as unknown as OperatingStatusSummary;
}

/** Active restriction types, or null when the read is unverified (never an empty list). */
export function activeRestrictionTypes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  const types: string[] = [];
  for (const row of value) {
    if (!isPlainRecord(row)) return null;
    if (!isNonBlankText(row.id) || ids.has(row.id)) return null;
    ids.add(row.id);
    if (!isSingleToken(row.type) || typeof row.isActive !== 'boolean') return null;
    if (row.isActive && !types.includes(row.type)) types.push(row.type);
  }
  return types;
}

export function validTransactionList(value: unknown): TransactionList | null {
  if (!isPlainRecord(value) || !Array.isArray(value.items)) return null;
  const ids = new Set<string>();
  for (const item of value.items) {
    if (!isPlainRecord(item)) return null;
    if (!isNonBlankText(item.id) || ids.has(item.id)) return null;
    ids.add(item.id);
    if (!isSingleToken(item.type) || !isSingleToken(item.status)) return null;
    if (!isSingleToken(item.direction)) return null;
    const amountOk =
      (typeof item.amountMinor === 'string' && /^-?\d+$/.test(item.amountMinor)) ||
      (typeof item.amountMinor === 'number' && Number.isSafeInteger(item.amountMinor));
    if (!amountOk) return null;
    if (typeof item.currency !== 'string' || !/^[A-Z]{3}$/.test(item.currency)) return null;
    const createdAtOk =
      isVerifiedTimestamp(item.createdAt) ||
      (item.createdAt instanceof Date && !Number.isNaN(item.createdAt.getTime()));
    if (!createdAtOk) return null;
    for (const text of [item.reference, item.narration]) {
      if (text !== undefined && text !== null && typeof text !== 'string') return null;
    }
  }
  if (value.pagination !== undefined && value.pagination !== null) {
    const page = value.pagination;
    if (!isPlainRecord(page)) return null;
    // The request is page=1&limit=5; a different echo is a different page than the one shown.
    if (page.page !== undefined && page.page !== 1) return null;
    if (page.limit !== undefined && page.limit !== 5) return null;
    if (page.total !== undefined) {
      if (!Number.isSafeInteger(page.total) || (page.total as number) < value.items.length)
        return null;
    }
    if (page.totalPages !== undefined) {
      if (!Number.isSafeInteger(page.totalPages) || (page.totalPages as number) < 0) return null;
    }
    if (page.hasNextPage !== undefined) {
      if (typeof page.hasNextPage !== 'boolean') return null;
      if (
        page.hasNextPage &&
        Number.isSafeInteger(page.total) &&
        (page.total as number) <= value.items.length
      )
        return null;
    }
  }
  return value as unknown as TransactionList;
}

async function safeGet<T>(path: string): Promise<SafeResult<T>> {
  try {
    return { value: await ApiClient.get<T>(path) };
  } catch (error) {
    const status =
      error && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: unknown }).status)
        : undefined;
    return { value: null, status };
  }
}

/**
 * Accepts the review payload only when it is structurally the projection this build understands.
 *
 * A partially-deployed backend must render "unavailable" rather than a half-empty readiness table —
 * a reviewer must never read a missing field as "requirement not met".
 */
/**
 * Renders the server's own refusal detail for a blocked activation.
 *
 * `PATCH /customers/:id` answers `409 ACTIVATION_CONFIGURATION_INCOMPLETE` with the exact products
 * and issue codes that are missing. Telling staff to "refresh and review" would be actively
 * misleading — refreshing never configures a missing fee rule. The server's issues are the only
 * actionable information, so they are what the operator is shown, in the order they appear:
 *   1. what happened, in plain language;
 *   2. exactly what is missing;
 *   3. the next action, and where it is taken;
 *   4. that nothing changed.
 */
function activationConfigurationMessage(error: unknown): string {
  const issues =
    error && typeof error === 'object' && 'issues' in error
      ? (error as { issues?: unknown }).issues
      : undefined;
  const described = Array.isArray(issues)
    ? issues
        .map((issue) => {
          if (!issue || typeof issue !== 'object') return null;
          const entry = issue as { code?: unknown; message?: unknown; productCode?: unknown };
          return typeof entry.message === 'string'
            ? entry.message
            : [entry.productCode, entry.code].filter(Boolean).join(' · ');
        })
        .filter((entry): entry is string => Boolean(entry))
    : [];
  const detail = described.length > 0 ? ` What is missing: ${described.join('; ')}.` : '';
  return `This customer was not activated. Their fees and limits are not fully set up yet, so the platform will not let them transact.${detail} Next action: a pricing or commercial administrator completes that configuration in Products & pricing, then you activate again from this screen. Nothing was changed — the customer is still ${'DRAFT'} or their previous status.`;
}

const PHONE_REFUSAL_PATTERN = /verified primary phone|verified phone|phone/i;

/**
 * Names the actual reason an activation was refused.
 *
 * The verified-primary-phone gate answers `400` with its own message, and the workspace used to
 * collapse every `400` into "blocked by a customer lifecycle rule" — which hid the one thing staff
 * could act on. A `400` whose message is not about the phone is still reported as a lifecycle rule,
 * but never as a phone problem they cannot fix.
 */
function activationRefusalMessage(status: number | undefined, message: string): string | null {
  if (status === 400 && PHONE_REFUSAL_PATTERN.test(message)) {
    return 'This customer was not activated. Activation needs one verified primary phone number, and this customer does not have one yet. Next action: open Personal information & contact, send the one-time code to the primary phone and verify it, then activate again from this screen. Nothing was changed — the customer is still DRAFT.';
  }
  if (status === 400) {
    return 'This customer was not activated. A customer lifecycle rule blocked the change. Next action: check the current lifecycle status and the lifecycle history above before trying again. Nothing was changed.';
  }
  return null;
}

const REQUIREMENT_STATES = ['MET', 'OUTSTANDING', 'UNAVAILABLE', 'BLOCKED'];

/**
 * C20/C21 — the registration review is verified before the reopened Overview (and the review
 * panel it feeds) renders it. Every field those surfaces dereference is checked; a malformed,
 * duplicated or cross-customer payload is unavailable rather than a half-empty readiness table
 * a reviewer could read as "requirement not met".
 */
export function normalizeRegistrationReview(
  value: unknown,
  customerId: string,
): RegistrationReview | null {
  if (!isPlainRecord(value) || value.customerId !== customerId) return null;
  if (!isNonBlankText(value.reference) || !isSingleToken(value.customerType)) return null;
  if (!isSingleToken(value.customerStatus) || typeof value.isSynthetic !== 'boolean') return null;
  if (!isSingleToken(value.financialEligibility)) return null;
  for (const text of [value.financialEligibilityReason, value.financialEligibilityMessage]) {
    if (text !== undefined && text !== null && typeof text !== 'string') return null;
  }
  if (!isNonBlankText(value.activationRoute) || !isVerifiedTimestamp(value.evaluatedAt))
    return null;
  if (typeof value.activatable !== 'boolean') return null;
  if (!Number.isSafeInteger(value.identityConflicts) || (value.identityConflicts as number) < 0)
    return null;
  if (!isPlainRecord(value.defaults)) return null;
  const customerClass = value.defaults.customerClass;
  if (!isPlainRecord(customerClass) || typeof customerClass.configured !== 'boolean') return null;
  for (const text of [customerClass.classCode, customerClass.className, customerClass.source]) {
    if (text !== undefined && text !== null && typeof text !== 'string') return null;
  }
  const kyc = value.defaults.kyc;
  if (!isPlainRecord(kyc) || !isSingleToken(kyc.level)) return null;
  if (kyc.status !== undefined && kyc.status !== null && !isSingleToken(kyc.status)) return null;
  if (kyc.assessment !== undefined && kyc.assessment !== null) {
    const assessment = kyc.assessment;
    if (
      !isPlainRecord(assessment) ||
      !isSingleToken(assessment.level) ||
      !isSingleToken(assessment.status)
    )
      return null;
    if (
      assessment.expiresAt !== null &&
      assessment.expiresAt !== undefined &&
      !isVerifiedTimestamp(assessment.expiresAt)
    )
      return null;
    if (
      assessment.reason !== undefined &&
      assessment.reason !== null &&
      typeof assessment.reason !== 'string'
    )
      return null;
  }
  if (!isPlainRecord(value.onboardingWorkflow)) return null;
  for (const text of [value.onboardingWorkflow.status, value.onboardingWorkflow.eligibility]) {
    if (text !== undefined && text !== null && !isSingleToken(text)) return null;
  }
  if (
    value.onboardingWorkflow.completed !== undefined &&
    typeof value.onboardingWorkflow.completed !== 'boolean'
  )
    return null;
  if (!isPlainRecord(value.restrictions) || !Array.isArray(value.restrictions.active)) return null;
  const restrictionTypes = new Set<string>();
  for (const type of value.restrictions.active) {
    if (!isSingleToken(type) || restrictionTypes.has(type)) return null;
    restrictionTypes.add(type);
  }
  if (!isPlainRecord(value.trustedEvidence) || !isSingleToken(value.trustedEvidence.state))
    return null;
  if (!Array.isArray(value.trustedEvidence.verifiedKinds)) return null;
  const verifiedKinds = new Set<string>();
  for (const kind of value.trustedEvidence.verifiedKinds) {
    if (!isSingleToken(kind) || verifiedKinds.has(kind)) return null;
    verifiedKinds.add(kind);
  }
  if (value.wallet !== null && value.wallet !== undefined) {
    const wallet = value.wallet;
    if (
      !isPlainRecord(wallet) ||
      !isNonBlankText(wallet.walletId) ||
      typeof wallet.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(wallet.currency) ||
      !isSingleToken(wallet.status)
    )
      return null;
  }
  if (value.verifiedTier !== undefined && value.verifiedTier !== null) {
    if (!isSingleToken(value.verifiedTier)) return null;
  }
  if (!Array.isArray(value.requirements) || !Array.isArray(value.outstanding)) return null;
  const codes = new Set<string>();
  for (const requirement of value.requirements) {
    if (!isPlainRecord(requirement)) return null;
    if (!isSingleToken(requirement.code) || codes.has(requirement.code)) return null;
    codes.add(requirement.code);
    if (!isNonBlankText(requirement.label)) return null;
    if (!REQUIREMENT_STATES.includes(requirement.state as string)) return null;
    if (
      requirement.detail !== undefined &&
      requirement.detail !== null &&
      !isNonBlankText(requirement.detail)
    )
      return null;
  }
  const outstanding = new Set<string>();
  for (const code of value.outstanding) {
    if (!isSingleToken(code) || outstanding.has(code)) return null;
    outstanding.add(code);
  }
  if (value.effectiveConfiguration !== undefined && value.effectiveConfiguration !== null) {
    const configuration = value.effectiveConfiguration;
    if (!isPlainRecord(configuration) || !Array.isArray(configuration.products)) return null;
    if (configuration.customerId !== undefined && configuration.customerId !== customerId)
      return null;
    const productCodes = new Set<string>();
    for (const product of configuration.products) {
      if (!isPlainRecord(product)) return null;
      if (!isSingleToken(product.productCode) || productCodes.has(product.productCode)) return null;
      productCodes.add(product.productCode);
      if (!isNonBlankText(product.productName)) return null;
      if (typeof product.currency !== 'string' || !/^[A-Z]{3}$/.test(product.currency)) return null;
      if (!isPlainRecord(product.fee)) return null;
      if (
        !['RESOLVED', 'ZERO', 'NOT_CONFIGURED', 'AMBIGUOUS'].includes(product.fee.status as string)
      )
        return null;
      if (product.fee.quote !== undefined && product.fee.quote !== null) {
        const quote = product.fee.quote;
        if (!isPlainRecord(quote)) return null;
        for (const amount of [
          quote.amountMinor,
          quote.feeMinor,
          quote.vatMinor,
          quote.totalMinor,
        ]) {
          if (typeof amount !== 'string' || !/^-?\d+$/.test(amount)) return null;
        }
      }
      if (!Array.isArray(product.limits)) return null;
      const dimensions = new Set<string>();
      for (const limit of product.limits) {
        if (!isPlainRecord(limit)) return null;
        if (!isSingleToken(limit.dimension) || dimensions.has(limit.dimension)) return null;
        dimensions.add(limit.dimension);
        if (!['RESOLVED', 'UNLIMITED', 'MISSING'].includes(limit.status as string)) return null;
        if (typeof limit.isUnlimited !== 'boolean') return null;
      }
    }
  }
  return value as unknown as RegistrationReview;
}

export const Customer360Workspace: React.FC<Customer360WorkspaceProps> = (props) => {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    props.customer.id,
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <Customer360WorkspaceContent key={key} {...props} />;
};

const Customer360WorkspaceContent: React.FC<Customer360WorkspaceProps> = ({
  customer,
  onBack,
  onCustomerUpdated,
  onNavigate,
  onOpenInstitutionWorkspace,
  onCustomerGuardChange,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const hasFunction = (code: string) => scopes.includes(code);
  const scopesKey = scopes.join('|');
  const [activeTab, setActiveTab] = useState<
    'overview' | 'personal' | 'proof' | 'wallets' | 'activity' | 'institutions' | 'access'
  >('overview');
  const [personalGuard, setPersonalGuard] = useState(false);
  const [personalBusy, setPersonalBusy] = useState(false);
  const [proofGuard, setProofGuard] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);
  const [pendingExit, setPendingExit] = useState<
    | 'overview'
    | 'personal'
    | 'proof'
    | 'wallets'
    | 'activity'
    | 'institutions'
    | 'access'
    | 'back'
    | null
  >(null);
  const exitDialogRef = useRef<HTMLElement>(null);
  const reportPersonalGuard = useCallback((guarded: boolean, busy: boolean) => {
    setPersonalGuard(guarded);
    setPersonalBusy(busy);
  }, []);
  const reportProofGuard = useCallback((guarded: boolean, busy: boolean) => {
    setProofGuard(guarded);
    setProofBusy(busy);
  }, []);
  useEffect(() => () => onCustomerGuardChange?.(false, false), [onCustomerGuardChange]);
  useDialogFocus(exitDialogRef, Boolean(pendingExit), () => setPendingExit(null));
  const [activitySearch, setActivitySearch] = useState('');
  const [activityType, setActivityType] = useState('ALL');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
  useEffect(() => {
    if (overviewLoading) setSelectedWalletId(null);
  }, [overviewLoading]);
  const [overviewReloadVersion, setOverviewReloadVersion] = useState(0);
  const statusLock = useRef(false);
  const [statusUnconfirmed, setStatusUnconfirmed] = useState(false);
  const [statusReviewLoaded, setStatusReviewLoaded] = useState(false);
  const [statusReviewStatus, setStatusReviewStatus] = useState<string | null>(null);
  const [statusReviewBusy, setStatusReviewBusy] = useState(false);
  const statusReviewLock = useRef(false);
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /**
   * C18/C19 — what was actually recorded, shown as its own confirmation panel so the operator
   * can refresh and verify the same record instead of trusting a toast. Null until a lifecycle
   * change is confirmed by the server.
   */
  const [recordedChange, setRecordedChange] = useState<{
    previousStatus: string;
    nextStatus: string;
    recordedAt: string;
    actor: string;
  } | null>(null);
  const [verifyState, setVerifyState] = useState<'idle' | 'checking' | 'confirmed' | 'unavailable'>(
    'idle',
  );
  const verifyLock = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useDialogFocus(dialogRef, Boolean(pendingStatus), () => {
    if (!isUpdatingStatus) setPendingStatus(null);
  });
  useEffect(() => {
    onCustomerGuardChange?.(
      personalGuard ||
        proofGuard ||
        statusUnconfirmed ||
        isUpdatingStatus ||
        Boolean(pendingStatus),
      personalBusy || proofBusy || isUpdatingStatus || statusReviewBusy || Boolean(pendingStatus),
    );
  }, [
    onCustomerGuardChange,
    personalGuard,
    proofGuard,
    statusUnconfirmed,
    isUpdatingStatus,
    pendingStatus,
    personalBusy,
    proofBusy,
    statusReviewBusy,
  ]);
  useEffect(() => {
    if (!statusUnconfirmed && !isUpdatingStatus) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [statusUnconfirmed, isUpdatingStatus]);

  // M01 — below 720px the Overview uses the frame's mobile composition (Next servicing task,
  // Profile overview, NGN wallet, Activity). CSS also toggles visibility so a resize without a
  // matchMedia event still lands on the right composition.
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 720px)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 720px)');
    const sync = () => setIsMobileViewport(query.matches);
    sync();
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync);
      return () => query.removeEventListener('change', sync);
    }
    return undefined;
  }, []);

  useEffect(() => {
    let active = true;
    const customerPath = encodeURIComponent(customer.id);
    setOverviewLoading(true);

    const phonePromise = hasFunction('customer.view')
      ? safeGet<PhoneVerificationSummary>(`/internal/customers/${customerPath}/phone-verification`)
      : Promise.resolve({ value: null });
    const readinessPromise = hasFunction('customer.view')
      ? safeGet<ReadinessSummary>(`/customers/${customerPath}/onboarding-readiness`)
      : Promise.resolve({ value: null });
    const eligibilityPromise = hasFunction('customer.view')
      ? safeGet<EligibilitySummary>(`/customers/${customerPath}/eligibility`)
      : Promise.resolve({ value: null });
    // Same `customer.view` requirement as the endpoint itself. Read together with the eligibility
    // read so one card can never show a decision and a refusal from different moments.
    const operatingStatusPromise = hasFunction('customer.view')
      ? safeGet<OperatingStatusSummary>(`/customers/${customerPath}/operating-status`)
      : Promise.resolve({ value: null });
    // `GET operating-status` deliberately does not expose restriction *types* (that projection stays
    // on the access-control read), so the active restrictions are read from their own governed
    // endpoint. Without them this card could say "no decision recorded" while a CONFIGURATION_REVIEW
    // restriction was refusing the customer's transactions — the exact confusion being fixed.
    const restrictionsPromise = hasFunction('customer.view')
      ? safeGet<Array<{ id: string; type: string; isActive: boolean }>>(
          `/customers/${customerPath}/restrictions`,
        )
      : Promise.resolve({ value: null });
    const transactionsPromise = hasFunction('customer.view_transactions')
      ? safeGet<TransactionList>(`/internal/customers/${customerPath}/transactions?page=1&limit=5`)
      : Promise.resolve({ value: null });
    const walletsPromise = hasFunction('customer.view_wallets')
      ? safeGet<unknown>(`/internal/customers/${customerPath}/wallets`)
      : Promise.resolve({ value: null });
    // Read-only readiness projection; it never activates anything, and `customer.view` is the same
    // function the endpoint itself requires.
    const reviewPromise = hasFunction('customer.view')
      ? safeGet<RegistrationReview>(`/internal/customers/${customerPath}/registration-review`)
      : Promise.resolve({ value: null });

    Promise.all([
      phonePromise,
      readinessPromise,
      eligibilityPromise,
      operatingStatusPromise,
      restrictionsPromise,
      transactionsPromise,
      walletsPromise,
      reviewPromise,
    ])
      .then(
        async ([
          phone,
          readiness,
          eligibility,
          operatingStatus,
          restrictions,
          transactions,
          wallets,
          review,
        ]) => {
          // Combined batch17+18: both restriction validators must verify the read.
          const restrictions17 = validCustomerActiveRestrictions(restrictions.value);
          const restrictions18 = activeRestrictionTypes(restrictions.value);
          const activeRestrictions =
            restrictions17 !== null && restrictions18 !== null ? restrictions17 : null;
          const validatedWallets = validateWallets(wallets.value, customer.id);
          const walletItems = validatedWallets?.data ?? [];
          const balancePairs = await Promise.all(
            walletItems.map(async (wallet) => {
              const result = await safeGet<unknown>(
                `/internal/customers/${customerPath}/wallets/${encodeURIComponent(wallet.id)}/balance`,
              );
              return [
                wallet.id,
                { ...result, value: validateBalance(result.value, wallet) },
              ] as const;
            }),
          );
          const balances = Object.fromEntries(balancePairs) as OverviewData['balances'];
          if (!active) return;
          setOverview({
            customerId: customer.id,
            phone,
            readiness,
            eligibility,
            operatingStatus,
            activeRestrictions,
            transactions: {
              ...transactions,
              // Combined batch17+18: both transaction validators must verify the page.
              value: validCustomerTransactionList(transactions.value)
                ? validTransactionList(transactions.value)
                : null,
            },
            wallets: { ...wallets, value: validatedWallets },
            balances,
            registrationReview: normalizeRegistrationReview(review.value, customer.id),
          });
          setOverviewLoading(false);
        },
      )
      .catch(() => {
        if (!active) return;
        setOverview({
          customerId: customer.id,
          phone: { value: null },
          readiness: { value: null },
          eligibility: { value: null },
          operatingStatus: { value: null },
          activeRestrictions: null,
          transactions: { value: null },
          wallets: { value: null },
          balances: {},
          registrationReview: null,
        });
        setOverviewLoading(false);
      });

    return () => {
      active = false;
    };
  }, [customer.id, scopesKey, overviewReloadVersion]);

  // A recorded name, or the staff-visible reference staff already use to find this customer. Never
  // the sentence "Name not recorded", which reads as if it were the name.
  const recorded = recordedName(customer);
  const customerName = recorded ?? identifyWhenUnnamed(customer);
  const visibleOverview = overview?.customerId === customer.id ? overview : null;
  // Combined batch17+18: both phone validators must verify; readiness/eligibility
  // use batch18's validators, which strictly supersede batch17's inline checks.
  const phone18 = validPhoneVerification(visibleOverview?.phone.value, customer.id);
  const phone =
    phone18 && validCustomerPhoneVerification(visibleOverview?.phone.value, customer.id)
      ? phone18
      : null;
  const readiness = validReadiness(visibleOverview?.readiness.value);
  const eligibilityRead = validEligibility(visibleOverview?.eligibility.value);
  const eligibility = eligibilityRead?.status ? eligibilityRead : null;
  // Independent of the eligibility read: this is the only surface that names FROZEN / BLACKLISTED /
  // SUSPENDED, so a restriction that blocks a transaction is never shown as "no decision".
  const operatingDecision = validOperatingStatus(
    visibleOverview?.operatingStatus.value,
    customer.id,
  );
  // `NO_DECISION_RECORDED` is the projection's own name for "nothing was refused". Every other
  // non-operable status (FROZEN, BLACKLISTED, SUSPENDED, REVOKED, INELIGIBLE, RESTRICTED, closed)
  // is a real refusal — whether or not a `customer_eligibilities` row exists, because a restriction
  // is enough on its own.
  const operatingRefusal =
    operatingDecision &&
    !operatingDecision.canOperate &&
    operatingDecision.status !== 'NO_DECISION_RECORDED';
  // Only these three are honoured by the admission gate; LIMITED / MANUAL_REVIEW / NONE are not, and
  // claiming otherwise would repeat the original mistake in the opposite direction.
  const ADMISSION_BLOCKING_RESTRICTIONS = ['BLACKLISTED', 'FROZEN', 'CONFIGURATION_REVIEW'];
  const blockingRestrictions = (visibleOverview?.activeRestrictions ?? []).filter((type) =>
    ADMISSION_BLOCKING_RESTRICTIONS.includes(type),
  );
  const primaryPhone = phone?.phones?.find((item) => item.isPrimary) ?? null;
  const transactionItems = Array.isArray(visibleOverview?.transactions.value?.items)
    ? visibleOverview.transactions.value.items
    : [];
  const walletItems = Array.isArray(visibleOverview?.wallets.value?.data)
    ? visibleOverview.wallets.value.data
    : [];
  const selectedWallet = walletItems.find((wallet) => wallet.id === selectedWalletId) ?? null;
  const walletsAvailable = Array.isArray(visibleOverview?.wallets.value?.data);
  const transactionsAvailable = Array.isArray(visibleOverview?.transactions.value?.items);
  const activityQuery = activitySearch.trim().toLowerCase();
  const visibleActivityItems = transactionItems.filter((transaction) => {
    if (activityType !== 'ALL' && transaction.type !== activityType) return false;
    if (!activityQuery) return true;
    const haystack = [
      transactionReference(transaction),
      transaction.type,
      transaction.type.replace(/_/g, ' '),
      transaction.status,
      transaction.direction,
      transaction.narration ?? '',
      safeCounterpartyLabel(transaction.counterparty) ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(activityQuery);
  });
  const walletCountLabel = walletItems.length === 1 ? '1 wallet' : `${walletItems.length} wallets`;
  const awaitingOverview = overviewLoading || !visibleOverview;
  const registrationReview = visibleOverview?.registrationReview ?? null;
  /*
   * The customer's own outstanding steps, taken from the SAME readiness result the review panel
   * renders — not a second opinion and not a second request. The readiness card used to read only
   * the onboarding workflow, so it could report "complete" with zero outstanding steps while the
   * customer still owed wallet setup. Deriving it here keeps the two surfaces agreeing by
   * construction: if the review says the customer owes a wallet, this summary says so too.
   */
  const customerSteps = useMemo(
    () =>
      registrationReview ? deriveStaffActivationReadiness(registrationReview).afterActivation : [],
    [registrationReview],
  );
  /**
   * The other half of that same list: what still blocks STAFF activation. It comes from one call to
   * `deriveStaffActivationReadiness` so this number and the review's "resolve N outstanding
   * requirements" can never disagree — they are the same array read twice.
   */
  const staffBlockingCount = useMemo(
    () =>
      registrationReview
        ? deriveStaffActivationReadiness(registrationReview).outstanding.length
        : 0,
    [registrationReview],
  );
  /** `"set up their wallet"` — reads after "The customer still needs to …". */
  const customerStepSummary = useMemo(() => {
    const phrases = customerSteps.map((step) =>
      step.code === 'wallet' ? 'set up their wallet' : `complete ${step.label.toLowerCase()}`,
    );
    if (phrases.length === 0) return '';
    if (phrases.length === 1) return phrases[0];
    return `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`;
  }, [customerSteps]);
  /**
   * The readiness card's own-words sentences, built once so no ternary has to carry a comment.
   *
   * Only the staff steps gate activation. The wallet is created in the customer's own app, after
   * activation, so counting it as a precondition told staff to wait for something the customer
   * cannot do yet — and on the draft fixture it read beside a check that had already passed.
   */
  const readinessOwnedCopy = useMemo(() => {
    if (customer.status === 'ACTIVE') {
      return 'Neither count blocks the activation already recorded. The customer step is the customer’s own wallet setup, taken in their app.';
    }
    // `readiness.missing` is the onboarding-workflow list, not the readiness blockers. Reading it
    // here is what put "resolve 2 outstanding requirements" beside "only the 1 staff step".
    const staffSteps = staffBlockingCount;
    const staff = `${staffSteps} staff requirement${staffSteps === 1 ? '' : 's'}`;
    if (customerSteps.length > 0) {
      return `Only the ${staff} must be clear before staff can activate this customer. The customer step is the customer’s own wallet setup, taken in their app — it does not block staff activation and it is not something staff can do for them.`;
    }
    if (staffSteps === 0) {
      return 'Both counts are zero: every staff requirement is met, and the customer has no step recorded. Activation itself is taken on the Overview tab.';
    }
    return `Only the ${staff} must be clear before staff can activate this customer. The customer has no step recorded.`;
  }, [customer.status, customerSteps.length, staffBlockingCount]);

  const tabs = [
    'overview',
    'personal',
    'proof',
    'wallets',
    'activity',
    'institutions',
    'access',
  ] as const;
  const tabIds = [
    'customer-overview-tab',
    'customer-personal-tab',
    'customer-proof-address-tab',
    'customer-wallets-tab',
    'customer-activity-tab',
    'customer-institutions-tab',
    'customer-access-tab',
  ];
  const requestTab = (
    tab: 'overview' | 'personal' | 'proof' | 'wallets' | 'activity' | 'institutions' | 'access',
  ) => {
    const guarded =
      activeTab === 'personal' ? personalGuard : activeTab === 'proof' ? proofGuard : false;
    const busy =
      activeTab === 'personal' ? personalBusy : activeTab === 'proof' ? proofBusy : false;
    if (tab !== activeTab && guarded) {
      if (!busy) setPendingExit(tab);
      return false;
    }
    setSelectedWalletId(null);
    setActiveTab(tab);
    return true;
  };
  const requestBack = () => {
    const guarded =
      statusUnconfirmed ||
      (activeTab === 'personal' ? personalGuard : activeTab === 'proof' ? proofGuard : false);
    const busy =
      isUpdatingStatus ||
      statusReviewBusy ||
      (activeTab === 'personal' ? personalBusy : activeTab === 'proof' ? proofBusy : false);
    if (guarded) {
      if (!busy) setPendingExit('back');
      return;
    }
    onBack();
  };
  const handleTabKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    if (requestTab(tabs[next])) document.getElementById(tabIds[next])?.focus();
  };

  /** C02 "Next action" summary card: one plain-language next step, never an inferred tier. */
  const nextActionLabel = (review: RegistrationReview | null): string => {
    if (!review) return 'Review account';
    if (review.requirements.some((requirement) => requirement.state !== 'MET')) {
      return 'Review registration requirements';
    }
    return review.activatable ? 'Review enrolment' : 'No action pending';
  };

  const availableStatusActions = useMemo(() => {
    const actions: Array<{ status: string; label: string; tone?: string }> = [];
    const allowed = (nextStatus: string) =>
      lifecycleTransitionAllowed(
        customer.status,
        nextStatus,
        scopes,
        Boolean(principal?.readOnlyPrincipal),
      );
    if (customer.status === 'DRAFT' && allowed('ACTIVE')) {
      actions.push({ status: 'ACTIVE', label: 'Activate' });
    }
    if (allowed('SUSPENDED')) {
      actions.push({ status: 'SUSPENDED', label: 'Suspend', tone: 'danger' });
    }
    if (customer.status === 'SUSPENDED' && allowed('ACTIVE')) {
      actions.push({ status: 'ACTIVE', label: 'Reactivate' });
    }
    if (allowed('CLOSED')) {
      actions.push({ status: 'CLOSED', label: 'Close customer', tone: 'danger' });
    }
    return actions;
  }, [customer.status, scopesKey, principal?.readOnlyPrincipal]);

  const confirmStatusChange = async () => {
    if (!pendingStatus || !principal || statusUnconfirmed || isUpdatingStatus || statusLock.current)
      return;
    if (
      !lifecycleTransitionAllowed(
        customer.status,
        pendingStatus,
        scopes,
        Boolean(principal.readOnlyPrincipal),
      )
    ) {
      setActionError(
        'This lifecycle change is no longer available for the customer’s current status in this session. Nothing was changed. Close this review and check the current status before acting again.',
      );
      return;
    }
    statusLock.current = true;
    setIsUpdatingStatus(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const receipt = await ApiClient.patch<unknown>(
        `/customers/${encodeURIComponent(customer.id)}`,
        {
          status: pendingStatus,
        },
      );
      if (!mounted.current) return;
      const updated = validDirectoryCustomer(receipt, customer.id);
      if (!updated || updated.status !== pendingStatus)
        throw new Error('Unconfirmed lifecycle receipt');
      onCustomerUpdated({ ...customer, ...updated });
      setRecordedChange({
        previousStatus: customer.status,
        nextStatus: updated.status,
        recordedAt: new Date().toISOString(),
        actor: recordedChangeActor(principal.roles),
      });
      setVerifyState('idle');
      setActionMessage(
        pendingStatus === 'ACTIVE'
          ? `${customerName} is now ACTIVE. Staff activation is complete. Their wallet and claim setup stay with the customer, and this step created neither.${
              recorded
                ? ''
                : ' This customer has no recorded name, so the reference above identifies them.'
            }`
          : `Customer status updated to ${pendingStatus}.`,
      );
      setPendingStatus(null);
      // Activation changes what every dependent panel may read: the readiness projection gains the
      // "Account activated by MonieNaija" step, the class of service gains the assignment activation
      // commits, and eligibility/wallets may change too. Without this the screen kept showing the
      // pre-activation snapshot next to an ACTIVE chip until the operator left and came back.
      setOverviewReloadVersion((version) => version + 1);
    } catch (error) {
      if (!mounted.current) return;
      const status =
        error && typeof error === 'object' && 'status' in error
          ? Number((error as { status?: unknown }).status)
          : undefined;
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      if (
        ![400, 401, 403, 404].includes(status ?? 0) &&
        code !== 'ACTIVATION_CONFIGURATION_INCOMPLETE'
      ) {
        setStatusUnconfirmed(true);
        setStatusReviewLoaded(false);
      }
      const refusalMessage =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message ?? '')
          : '';
      setActionError(
        status === 409 && code === 'ACTIVATION_CONFIGURATION_INCOMPLETE'
          ? activationConfigurationMessage(error)
          : status === 409
            ? 'This customer was not activated. The lifecycle status changed while this screen was open, so the change conflicts with the customer’s current state. Next action: refresh the customer for lifecycle review below, confirm the current status, then act again. Nothing was changed by this attempt.'
            : (activationRefusalMessage(status, refusalMessage) ??
              (status === 400
                ? 'This customer was not activated. A customer lifecycle rule blocked the change. Next action: check the current lifecycle status above before trying again. Nothing was changed.'
                : status === 401 || status === 403 || status === 404
                  ? 'This customer was not activated. This session is not allowed to change the customer’s lifecycle, or the customer is no longer available. Next action: confirm your permissions with an administrator before trying again. Nothing was changed.'
                  : 'The customer status change could not be confirmed. Return to the directory, refresh and review the customer record before any later action. This safeguard is local to this workspace.')),
      );
      // A refusal is still the moment the review panel most needs to be truthful: a refusal is
      // frequently caused by configuration the review already reports, and the reload proves the
      // customer really is unchanged rather than leaving a stale optimistic view on screen.
      if (!statusUnconfirmed) setOverviewReloadVersion((version) => version + 1);
    } finally {
      statusLock.current = false;
      if (mounted.current) setIsUpdatingStatus(false);
    }
  };

  const refreshStatusForReview = async () => {
    if (!statusUnconfirmed || statusReviewLock.current || isUpdatingStatus) return;
    statusReviewLock.current = true;
    setStatusReviewBusy(true);
    setStatusReviewLoaded(false);
    setStatusReviewStatus(null);
    try {
      const reopened = await ApiClient.get<unknown>(
        `/internal/customers/${encodeURIComponent(customer.id)}`,
      );
      if (!mounted.current) return;
      const fresh = validDirectoryCustomer(reopened, customer.id);
      if (!fresh) throw new Error('Invalid customer record');
      onCustomerUpdated({ ...customer, ...fresh, primaryContact: null });
      setStatusReviewStatus(fresh.status);
      setStatusReviewLoaded(true);
      setActionError(null);
    } catch {
      if (mounted.current)
        setActionError('Customer status review could not be loaded. Actions remain locked.');
    } finally {
      statusReviewLock.current = false;
      if (mounted.current) setStatusReviewBusy(false);
    }
  };

  return (
    <main className="customer-management cm-workspace">
      <div className="cm-workspace-topline">
        <button
          className="cm-back-button"
          type="button"
          onClick={requestBack}
          disabled={
            isUpdatingStatus ||
            statusReviewBusy ||
            (activeTab === 'personal' && personalBusy) ||
            (activeTab === 'proof' && proofBusy)
          }
        >
          ← Back to directory
        </button>
      </div>
      <nav className="cm-360-crumbs" aria-label="Breadcrumb">
        <span>Customers</span> <span aria-hidden="true">/</span> <span>Customer 360°</span>
      </nav>
      <p className="cm-360-title">Customer 360°</p>
      <p className="cm-360-lede">
        One customer record. Identity, account state, eligibility and servicing remain distinct.
      </p>

      <header className="cm-profile-header">
        <div className="cm-avatar" aria-hidden="true">
          {(recorded ?? '#')
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word.charAt(0))
            .join('')
            .toUpperCase()}
        </div>
        <div className="cm-profile-heading">
          <h1>{customerName}</h1>
          {!recorded && (
            <p className="cm-subtitle" data-testid="c360-name-not-recorded">
              No name recorded for this customer; identified by their reference.
            </p>
          )}
          {customer.legalName &&
            customer.displayName &&
            customer.legalName !== customer.displayName && (
              <p className="cm-subtitle">Legal name: {customer.legalName}</p>
            )}
          <div className="cm-profile-chips">
            <span className={`cm-status cm-status-${customer.status.toLowerCase()}`}>
              {CUSTOMER_STATUSES[customer.status] ?? customer.status}
            </span>
            <span className="cm-chip">{plainWords(customer.type)}</span>
            <span className="cm-chip">
              {plainWords(customer.kycLevel)} · {plainWords(customer.kycStatus)}
            </span>
            <span className="cm-reference">{maskCustomerReference(customer.reference)}</span>
          </div>
        </div>
      </header>

      <div className="cm-tabs" role="tablist" aria-label="Customer 360 sections">
        <button
          id="customer-overview-tab"
          className={`cm-tab ${activeTab === 'overview' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          tabIndex={activeTab === 'overview' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 0)}
          aria-controls="customer-overview-panel"
          onClick={() => requestTab('overview')}
        >
          Overview
        </button>
        <button
          id="customer-personal-tab"
          className={`cm-tab ${activeTab === 'personal' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'personal'}
          tabIndex={activeTab === 'personal' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 1)}
          aria-controls="customer-personal-panel"
          onClick={() => requestTab('personal')}
        >
          Personal information & contact
        </button>
        <button
          id="customer-proof-address-tab"
          className={`cm-tab ${activeTab === 'proof' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'proof'}
          tabIndex={activeTab === 'proof' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 2)}
          aria-controls="customer-proof-address-panel"
          onClick={() => requestTab('proof')}
        >
          Address evidence
        </button>
        <button
          id="customer-wallets-tab"
          className={`cm-tab ${activeTab === 'wallets' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'wallets'}
          tabIndex={activeTab === 'wallets' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 3)}
          aria-controls="customer-wallets-panel"
          onClick={() => requestTab('wallets')}
        >
          Wallets
        </button>
        <button
          id="customer-activity-tab"
          className={`cm-tab ${activeTab === 'activity' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'activity'}
          tabIndex={activeTab === 'activity' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 4)}
          aria-controls="customer-activity-panel"
          onClick={() => requestTab('activity')}
        >
          Activity
        </button>
        <button
          id="customer-institutions-tab"
          className={`cm-tab ${activeTab === 'institutions' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'institutions'}
          tabIndex={activeTab === 'institutions' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 5)}
          aria-controls="customer-institutions-panel"
          onClick={() => requestTab('institutions')}
        >
          Institutions
        </button>
        <button
          id="customer-access-tab"
          className={`cm-tab ${activeTab === 'access' ? 'is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'access'}
          tabIndex={activeTab === 'access' ? 0 : -1}
          onKeyDown={(event) => handleTabKey(event, 6)}
          aria-controls="customer-access-panel"
          onClick={() => requestTab('access')}
        >
          Access &amp; support
        </button>
      </div>

      {actionMessage && (
        <div className="cm-notice" role="status">
          {actionMessage}
        </div>
      )}
      {recordedChange && (
        <section className="cm-card cm-recorded-change" aria-label="Customer change recorded">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">CUSTOMER CHANGE RECORDED</p>
              <h2>Recorded change</h2>
            </div>
          </div>
          <dl className="cm-detail-grid">
            <div>
              <dt>Customer</dt>
              <dd>
                {recorded ?? identifyWhenUnnamed(customer)} ·{' '}
                {maskCustomerReference(customer.reference)}
              </dd>
            </div>
            <div>
              <dt>Changed item</dt>
              <dd>
                Account lifecycle: {recordedChange.previousStatus} → {recordedChange.nextStatus}
              </dd>
            </div>
            <div>
              <dt>Recorded at</dt>
              <dd>{formatDateTime(recordedChange.recordedAt)}</dd>
            </div>
            <div>
              <dt>Actor</dt>
              <dd>{recordedChange.actor}</dd>
            </div>
          </dl>
          <div className="cm-actions-row">
            <button
              className="cm-button cm-button-primary"
              type="button"
              disabled={verifyState === 'checking'}
              onClick={() => {
                if (verifyLock.current) return;
                verifyLock.current = true;
                setVerifyState('checking');
                Promise.all([
                  ApiClient.get<unknown>(`/internal/customers/${encodeURIComponent(customer.id)}`),
                  Promise.resolve(setOverviewReloadVersion((version) => version + 1)),
                ])
                  .then(([reopened]) => {
                    if (!mounted.current) return;
                    const fresh = validDirectoryCustomer(reopened, customer.id);
                    const ok = Boolean(fresh && fresh.status === recordedChange.nextStatus);
                    if (ok && fresh) {
                      onCustomerUpdated({
                        ...customer,
                        ...fresh,
                        primaryContact: fresh.primaryContact ?? customer.primaryContact ?? null,
                      });
                    }
                    setVerifyState(ok ? 'confirmed' : 'unavailable');
                  })
                  .catch(() => {
                    if (mounted.current) setVerifyState('unavailable');
                  })
                  .finally(() => {
                    verifyLock.current = false;
                  });
              }}
            >
              {verifyState === 'checking' ? 'Refreshing…' : 'Refresh and verify'}
            </button>
            <button
              className="cm-button cm-button-secondary"
              type="button"
              onClick={() => setRecordedChange(null)}
            >
              Dismiss recorded change
            </button>
          </div>
          {verifyState === 'confirmed' && (
            <p className="cm-muted" role="status">
              Reopened record shows {recordedChange.nextStatus}. The panel and directory status were
              refreshed from the server.
            </p>
          )}
          {verifyState === 'unavailable' && (
            <p className="cm-muted" role="status">
              The reopened record could not be confirmed. Refresh the customer and review its status
              before any later action.
            </p>
          )}
        </section>
      )}
      {actionError && !pendingStatus && (
        <div className="cm-error" role="alert">
          {actionError}
        </div>
      )}
      {statusUnconfirmed && !pendingStatus && (
        <section
          className="cm-policy-notice cm-policy-notice-warning"
          aria-labelledby="cm-status-review-title"
        >
          <h2 id="cm-status-review-title">Customer lifecycle review required</h2>
          <p>
            The previous action may have taken effect or conflicted. Refresh the customer and
            inspect its current status and available audit history before another action. A refresh
            cannot rule out a late commit. This lock is local and is lost on exit or session change.
          </p>
          <button
            type="button"
            className="cm-button cm-button-secondary"
            disabled={statusReviewBusy}
            onClick={() => void refreshStatusForReview()}
          >
            {statusReviewBusy ? 'Refreshing…' : 'Refresh customer for lifecycle review'}
          </button>
          {statusReviewLoaded && (
            <p>
              Current returned status: <strong>{statusReviewStatus}</strong>.{' '}
              <button
                type="button"
                className="cm-button cm-button-secondary"
                onClick={() => {
                  setStatusUnconfirmed(false);
                  setStatusReviewLoaded(false);
                  setActionMessage(
                    'Review acknowledged. Check the current status and audit history before a new action.',
                  );
                }}
              >
                I reviewed customer status and audit history
              </button>
            </p>
          )}
        </section>
      )}

      {activeTab === 'overview' ? (
        <section
          id="customer-overview-panel"
          role="tabpanel"
          aria-labelledby="customer-overview-tab"
          className="cm-workspace-content"
        >
          {customer.status === 'DRAFT' && (
            <p className="cm-policy-note" role="note" aria-label="Saved registration draft">
              <strong>Saved draft.</strong> This customer record exists as a DRAFT. Continuing the
              saved registration does not imply activation, wallet creation or financial eligibility
              — the real assessment and eligibility steps still have to be completed.
            </p>
          )}
          {/* C02 — identity, account state, eligibility and servicing stay distinct. */}
          <div className="cm-summary-strip" aria-label="Customer at a glance">
            <div className="cm-summary-card">
              <p className="cm-eyebrow">ACCOUNT</p>
              <p className="cm-summary-value">
                {CUSTOMER_STATUSES[customer.status] ?? customer.status}
              </p>
              <p className="cm-secondary-line">
                {customer.status === 'DRAFT' ? 'Not activated' : 'Lifecycle only'}
              </p>
            </div>
            <div className="cm-summary-card">
              <p className="cm-eyebrow">KYC ASSESSMENT</p>
              <p className="cm-summary-value">
                {customer.status === 'DRAFT' &&
                (customer.kycStatus === 'PENDING' || !customer.kycStatus)
                  ? 'Not assessed'
                  : customer.kycStatus
                    ? `${plainWords(customer.kycLevel)} · ${plainWords(customer.kycStatus)}`
                    : 'Unavailable'}
              </p>
              <p className="cm-secondary-line">Not institution eligibility</p>
            </div>
            <div className="cm-summary-card">
              <p className="cm-eyebrow">NEXT ACTION</p>
              <p className="cm-summary-value">
                {awaitingOverview ? 'Checking…' : nextActionLabel(registrationReview)}
              </p>
              <p className="cm-secondary-line">
                {eligibility?.status === 'ELIGIBLE'
                  ? 'Eligibility recorded'
                  : 'Eligibility separate from readiness'}
              </p>
            </div>
          </div>

          {customer.status === 'DRAFT' && (
            <CustomerDraftOverviewCards
              customer={customer}
              phoneVerified={phone ? Boolean(phone.activationGate?.verifiedPrimaryPhone) : null}
              walletCount={awaitingOverview ? null : walletsAvailable ? walletItems.length : null}
              eligibilityStatus={eligibility?.status ?? null}
              operatingRefusal={Boolean(operatingRefusal)}
              transactionRead={
                awaitingOverview
                  ? { state: 'loading' }
                  : !hasFunction('customer.view_transactions')
                    ? { state: 'restricted' }
                    : visibleOverview?.transactions.status === 404 ||
                        visibleOverview?.transactions.status === 403
                      ? { state: 'unavailable' }
                      : !transactionsAvailable
                        ? { state: 'failed' }
                        : {
                            // "No recorded financial activity" requires a SUCCESSFUL authoritative
                            // empty read: an array with a numeric pagination.total of 0. An empty
                            // array alone (no total) proves nothing either way.
                            state:
                              typeof visibleOverview?.transactions.value?.pagination?.total ===
                                'number' &&
                              visibleOverview.transactions.value.pagination.total === 0
                                ? 'empty'
                                : 'nonEmpty',
                            rowCount: transactionItems.length,
                            total:
                              typeof visibleOverview?.transactions.value?.pagination?.total ===
                              'number'
                                ? visibleOverview.transactions.value.pagination.total
                                : null,
                          }
              }
              onContinueContact={() => requestTab('personal')}
            />
          )}

          {customer.status === 'DRAFT' && (
            <h2 className="cm-draft-detail-heading">
              Registration record and activation requirements
            </h2>
          )}

          {/* M01 — the approved mobile (390px) composition, rendered only below 720px. */}
          {isMobileViewport && customer.status !== 'DRAFT' && (
            <CustomerMobileOverview
              customerType={customer.type}
              customerStatus={customer.status}
              phoneLine={
                phone?.activationGate?.verifiedPrimaryPhone
                  ? 'Verified · redacted'
                  : primaryPhone || customer.primaryContact?.maskedValue
                    ? 'Not verified · redacted'
                    : hasFunction('customer.view')
                      ? 'Not recorded'
                      : 'Restricted'
              }
              readinessLine={
                awaitingOverview
                  ? 'Checking…'
                  : customer.status === 'ACTIVE'
                    ? 'Profile review pending'
                    : readiness?.status === 'READY'
                      ? 'Ready for staff activation'
                      : 'Profile review pending'
              }
              nextServicingTitle={
                awaitingOverview
                  ? 'Checking next servicing task'
                  : nextActionLabel(registrationReview)
              }
              nextServicingDetail={
                awaitingOverview
                  ? 'The registration review is still loading.'
                  : eligibility?.status === 'ELIGIBLE'
                    ? 'Eligibility is recorded; the next action is a servicing step, not a tier upgrade.'
                    : 'Institution KYC remains pending. The active customer account does not grant financial eligibility at this institution.'
              }
              showReviewEnrolment={
                !awaitingOverview && nextActionLabel(registrationReview) === 'Review enrolment'
              }
              onReviewEnrolment={() => requestTab('institutions')}
              walletCurrency={walletItems[0]?.currency ?? null}
              walletBalance={
                !hasFunction('customer.view_wallets')
                  ? 'Restricted'
                  : awaitingOverview
                    ? 'Loading…'
                    : !walletsAvailable
                      ? 'Unavailable'
                      : walletItems.length === 0
                        ? 'No wallet recorded'
                        : visibleOverview?.balances[walletItems[0].id]?.value
                          ? formatMinorAmount(
                              visibleOverview.balances[walletItems[0].id].value!.balanceMinor,
                              visibleOverview.balances[walletItems[0].id].value!.currency,
                            )
                          : 'Balance unavailable'
              }
              latestTransaction={
                transactionItems.length > 0
                  ? {
                      reference: transactionReference(transactionItems[0]),
                      type: transactionItems[0].type.replace(/_/g, ' '),
                      amount: formatMinorAmount(
                        transactionItems[0].amountMinor,
                        transactionItems[0].currency,
                      ),
                      state: transactionItems[0].status,
                    }
                  : null
              }
              transactionsNote={
                !hasFunction('customer.view_transactions')
                  ? 'Transaction history is restricted to authorized transaction viewers.'
                  : awaitingOverview
                    ? 'Loading recent transactions…'
                    : !transactionsAvailable
                      ? 'Recent transactions are unavailable.'
                      : null
              }
              onOpenActivity={() => requestTab('activity')}
            />
          )}

          {/* C20/C21 — the approved frame's two-column Overview: Profile overview + Recent activity on
              the left, Readiness & operating decision + Wallet & service context on the right. Every
              card is the same component and read the workspace already made — no extra request. */}
          <div className="cm-overview-grid cm-overview-grid--c20">
            <div className="cm-overview-column cm-overview-column--main">
              <article className="cm-card cm-card-wide">
                <div className="cm-card-heading">
                  <div>
                    <p className="cm-eyebrow">CUSTOMER SUMMARY</p>
                    <h2>Profile overview</h2>
                  </div>
                  <span className={`cm-status cm-status-${customer.status.toLowerCase()}`}>
                    {CUSTOMER_STATUSES[customer.status] ?? customer.status}
                  </span>
                </div>
                <dl className="cm-detail-grid cm-profile-rows">
                  <div>
                    <dt>Display name</dt>
                    <dd>{customer.displayName || 'Not recorded'}</dd>
                  </div>
                  <div>
                    <dt>Legal name</dt>
                    <dd>{customer.legalName || 'Not recorded'}</dd>
                  </div>
                  <div>
                    <dt>Customer type</dt>
                    <dd>{plainWords(customer.type)}</dd>
                  </div>
                  <div>
                    <dt>Registered</dt>
                    <dd>{formatDate(customer.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>KYC level</dt>
                    <dd>{plainWords(customer.kycLevel)}</dd>
                  </div>
                  <div>
                    <dt>KYC status</dt>
                    <dd>{plainWords(customer.kycStatus)}</dd>
                  </div>
                  <div>
                    <dt>Primary contact</dt>
                    <dd>
                      {primaryPhone?.maskedValue ??
                        customer.primaryContact?.maskedValue ??
                        (hasFunction('customer.view') ? 'Not recorded' : 'Restricted')}
                    </dd>
                  </div>
                  <div>
                    <dt>Phone verification</dt>
                    <dd>
                      {phone?.activationGate?.verifiedPrimaryPhone
                        ? 'Verified primary phone'
                        : phone
                          ? 'Not verified'
                          : hasFunction('customer.view')
                            ? 'Unavailable'
                            : 'Restricted'}
                    </dd>
                  </div>
                </dl>
                <details className="cm-technical-details">
                  <summary>Technical identifiers &amp; request context</summary>
                  <dl>
                    <div>
                      <dt>Customer ID</dt>
                      <dd>
                        <code>{customer.id}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Reference</dt>
                      <dd>
                        <code>{maskCustomerReference(customer.reference)}</code>
                      </dd>
                    </div>
                  </dl>
                </details>
                {availableStatusActions.length > 0 && (
                  <div className="cm-actions-row" aria-label="Customer lifecycle actions">
                    {availableStatusActions.map((action) => (
                      <button
                        key={action.status}
                        className={`cm-button ${action.tone === 'danger' ? 'cm-button-danger' : 'cm-button-primary'}`}
                        type="button"
                        disabled={statusUnconfirmed}
                        onClick={() => {
                          setPendingStatus(action.status);
                          setActionError(null);
                        }}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}
              </article>

              {customer.status !== 'DRAFT' && (
                <article className="cm-card cm-card-wide cm-recent-activity">
                  <div className="cm-card-heading">
                    <div>
                      <p className="cm-eyebrow">ACTIVITY</p>
                      <h2>Recent activity</h2>
                    </div>
                    {hasFunction('customer.view_transactions') && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => requestTab('activity')}
                      >
                        Open activity →
                      </button>
                    )}
                  </div>
                  {!hasFunction('customer.view_transactions') ? (
                    <p className="cm-muted">
                      Transaction history is restricted to authorized transaction viewers.
                    </p>
                  ) : awaitingOverview ? (
                    <p className="cm-muted">Loading recent transactions…</p>
                  ) : !transactionsAvailable ? (
                    <p className="cm-muted" role="status">
                      Recent transactions are unavailable.
                    </p>
                  ) : transactionItems.length === 0 ? (
                    <p className="cm-empty-state">No recent transactions are available.</p>
                  ) : (
                    <div className="cm-activity-table-wrap">
                      <table className="cm-activity-table">
                        <thead>
                          <tr>
                            <th scope="col">Reference</th>
                            <th scope="col">Type / amount</th>
                            <th scope="col">State</th>
                          </tr>
                        </thead>
                        <tbody>
                          {transactionItems.slice(0, 3).map((transaction) => (
                            <tr key={transaction.id}>
                              <td>
                                <strong>{transactionReference(transaction)}</strong>
                                <span className="cm-secondary-line">
                                  {formatDateTime(transaction.createdAt)}
                                </span>
                              </td>
                              <td>
                                {plainWords(transaction.type)}
                                <span className="cm-secondary-line">
                                  {formatMinorAmount(transaction.amountMinor, transaction.currency)}
                                </span>
                              </td>
                              <td>
                                <span
                                  className={`cm-status cm-status-${movementTone(transaction.status)}`}
                                >
                                  {plainWords(transaction.status)}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              )}
            </div>

            <div className="cm-overview-column cm-overview-column--aside">
              <div
                className="cm-card cm-overview-panel"
                role="group"
                aria-label="Readiness and operating decision"
              >
                <div className="cm-card-heading">
                  <div>
                    <h2>Readiness &amp; operating decision</h2>
                  </div>
                </div>
                <article className="cm-card">
                  <div className="cm-card-heading">
                    <div>
                      <p className="cm-eyebrow">ONBOARDING</p>
                      <h3>Readiness</h3>
                    </div>
                  </div>
                  {awaitingOverview ? (
                    <p className="cm-muted">Loading readiness…</p>
                  ) : readiness ? (
                    <>
                      {/*
                    This card is the onboarding WORKFLOW readiness (`/onboarding-readiness`), not the
                    activation decision. An ACTIVE customer whose onboarding workflow was never
                    completed — which is normal after a verified-KYC activation that had no address or
                    document on file — is reported NOT_READY here, and the bare "Not ready" beside an
                    ACTIVE chip read as a contradiction to staff. Lifecycle state is the authority on
                    activation, so the card names it rather than implying activation failed.
                  */}
                      {/*
                    One summary, both outcomes.

                    `readiness` here is the onboarding WORKFLOW (`/onboarding-readiness`); the
                    customer's own claim steps live in the registration review. Reading only the
                    workflow made the card say "the onboarding workflow is complete" with zero
                    outstanding steps on a customer who still owed wallet setup — two truths from
                    two places, presented as if one contradicted the other. So the summary combines
                    the lifecycle decision with the customer's step derived from the SAME readiness
                    result the review panel uses (deriveStaffActivationReadiness), and every count
                    below says whose steps it is counting.
                  */}
                      <p
                        className={`cm-large-value ${customer.status === 'ACTIVE' ? 'cm-positive' : 'cm-warning'}`}
                        data-testid="b02-readiness-headline"
                      >
                        {customer.status === 'ACTIVE'
                          ? 'Staff activation complete'
                          : readiness.status === 'READY'
                            ? 'Ready for staff activation'
                            : 'Not activated yet'}
                      </p>
                      <p className="cm-supporting-text" data-testid="b02-readiness-detail">
                        {customer.status === 'ACTIVE'
                          ? customerStepSummary
                            ? `Staff activation complete. The customer still needs to ${customerStepSummary}.`
                            : 'Staff activation complete. The customer has no outstanding step recorded.'
                          : readiness.status === 'READY'
                            ? 'Every staff requirement is met. Activation itself is taken on the Overview tab.'
                            : 'The staff requirements below must be met before the customer can be activated.'}
                      </p>
                      {/*
                    One card, three numbers that used to look like the same number.

                    "1 outstanding staff step · 1 outstanding customer step" (this note) sat beside
                    "resolve 2 outstanding requirements" (the review's activation list) and inside a
                    section headed "5 of 8 met" (which counts the wallet, a customer step, as well).
                    All three were correct and each counted a different population, but a bare number
                    beside another bare number reads as a contradiction.

                    They are now labelled by what they actually cover: the workflow tasks in the
                    onboarding workflow, and the readiness requirements split by who owns them. The
                    two readiness numbers come from the same list, so they add up.
                  */}
                      <p className="cm-supporting-text" data-testid="b02-readiness-counts">
                        Onboarding workflow ({readiness.onboardingStatus ?? 'Not started'}):{' '}
                        <strong>
                          {readiness.missing.length} outstanding onboarding task
                          {readiness.missing.length === 1 ? '' : 's'}
                        </strong>
                        {' · '}
                        Readiness requirements:{' '}
                        <strong>
                          {readiness.missing.length === 0 && customerSteps.length === 0
                            ? 'all met'
                            : `${customerSteps.length === 0 ? (customer.status === 'ACTIVE' ? 'none outstanding' : 'none open') : `${customerSteps.length} open in the customer's own app`}, ${
                                customer.status === 'ACTIVE'
                                  ? 'activation is complete'
                                  : `${staffBlockingCount} blocking staff activation`
                              }`}
                        </strong>
                      </p>
                      <p className="cm-muted" data-testid="b02-readiness-owned">
                        {readinessOwnedCopy}
                      </p>
                    </>
                  ) : (
                    <p className="cm-muted">
                      {hasFunction('customer.view')
                        ? 'Readiness summary is unavailable.'
                        : 'Readiness is restricted.'}
                    </p>
                  )}
                </article>

                <article className="cm-card" data-testid="c360-operating-decision">
                  <div className="cm-card-heading">
                    <div>
                      <p className="cm-eyebrow">ELIGIBILITY</p>
                      <h3>Operating decision</h3>
                    </div>
                  </div>
                  {awaitingOverview ? (
                    <p className="cm-muted">Loading eligibility…</p>
                  ) : eligibility?.status ? (
                    <>
                      <p className="cm-large-value" data-testid="c360-operating-decision-status">
                        {eligibility.status}
                      </p>
                      <p className="cm-muted">
                        Updated {formatDateTime(eligibility.statusChangedAt)}
                      </p>
                      <p className="cm-muted" data-testid="c360-operating-decision-source">
                        A recorded governance decision, not the per-transaction check. Each
                        transaction is still checked again when it is attempted — see Transaction
                        access in the registration review below.
                      </p>
                      <details className="cm-muted" data-testid="c360-operating-decision-details">
                        <summary>Technical details for support</summary>
                        <p>Recorded decision code: {eligibility.status}</p>
                        <p>
                          Changed at:{' '}
                          {eligibility.statusChangedAt
                            ? formatDateTime(eligibility.statusChangedAt)
                            : 'not recorded'}
                        </p>
                      </details>
                      {eligibility.status !== 'ELIGIBLE' ? (
                        // The decision itself refuses the customer: that is a block, and it must not
                        // read like the "no decision" state above.
                        <p className="cm-muted" data-testid="c360-operating-decision-block">
                          This recorded decision blocks the customer&apos;s transactions. Clearing
                          it means recording a new decision, which is a governance act and is not
                          available from this read-only card.
                        </p>
                      ) : null}
                    </>
                  ) : visibleOverview?.eligibility.status === 404 ? (
                    <p className="cm-muted">{'Eligibility summary is unavailable.'}</p>
                  ) : operatingRefusal ? (
                    // No `customer_eligibilities` row, yet the projection refuses the customer: the
                    // refusal comes from a restriction or lifecycle state, and it is the one thing on
                    // this card that actually blocks a transaction. Naming it here keeps "no decision
                    // recorded" from being read as the reason a transfer was refused.
                    <>
                      <p className="cm-large-value" data-testid="c360-operating-decision-status">
                        {operatingDecision?.status === 'INELIGIBLE'
                          ? 'Marked ineligible'
                          : operatingDecision?.status === 'RESTRICTED'
                            ? 'Restricted'
                            : (operatingDecision?.status ?? 'Blocked')}
                      </p>
                      <p className="cm-muted" data-testid="c360-operating-decision-source">
                        No eligibility decision is recorded, so this comes from a restriction or the
                        customer&apos;s lifecycle state rather than from a governance decision.
                      </p>
                      <details className="cm-muted" data-testid="c360-operating-decision-details">
                        <summary>Technical details for support</summary>
                        <p>Operating status code: {operatingDecision?.status}</p>
                        <p>Eligibility decision recorded: no</p>
                      </details>
                      <p className="cm-muted" data-testid="c360-operating-decision-block">
                        This is a restriction that blocks this customer&apos;s transactions. It is
                        not staff activation, and it is not an eligibility decision.
                      </p>
                      <p className="cm-muted">
                        {/* `customer.activate` only governs DRAFT -> ACTIVE. For a customer who is
                        already ACTIVE, pointing at that permission sends the operator to a
                        colleague who cannot help either — so the card names what does resolve a
                        restriction (the recovery card) instead. */}
                        {customer.status === 'ACTIVE'
                          ? 'Next action: none on this card. A CONFIGURATION_REVIEW restriction is cleared by the Configuration recovery card below; any other restriction is lifted by the team that owns it, and this read-only summary stores no control that changes one.'
                          : hasFunction('customer.activate')
                            ? 'Next action: none on this card. This read-only summary stores no control that changes a restriction.'
                            : 'Next action: none available to you. Lifting a restriction needs the customer.activate permission, which your role does not hold.'}
                      </p>
                    </>
                  ) : (
                    // No decision recorded is the NORMAL state, not a fault, and it is not the same
                    // thing as the transaction gate refusing the customer. Saying so here is what
                    // stops this card from appearing to contradict the readiness projection below,
                    // which evaluates admission live.
                    <>
                      <p className="cm-large-value" data-testid="c360-operating-decision-status">
                        No decision recorded
                      </p>
                      <p className="cm-muted" data-testid="c360-operating-decision-source">
                        No operator has recorded an eligibility decision for this customer. That is
                        the normal state, and it is not a block: each transaction is checked on its
                        own when it is attempted, and that check does not read a recorded decision.
                      </p>
                      <details className="cm-muted" data-testid="c360-operating-decision-details">
                        <summary>Technical details for support</summary>
                        <p>Operating status code: {operatingDecision?.status ?? 'unknown'}</p>
                        <p>Eligibility decision recorded: no</p>
                        <p>Active restrictions: {blockingRestrictions.join(', ') || 'none'}</p>
                      </details>
                      {blockingRestrictions.length > 0 ? (
                        // The decision really is absent, but a restriction is refusing the customer's
                        // transactions. Saying only "no decision recorded" would hide the actual block.
                        <p className="cm-muted" data-testid="c360-operating-decision-block">
                          Separately, an active {blockingRestrictions.join(' + ')} restriction is in
                          force, and that is what blocks this customer&apos;s transactions — not an
                          eligibility decision, and not staff activation
                          {customer.status === 'ACTIVE' ? ', which is already complete' : ''}.
                        </p>
                      ) : null}
                      <p className="cm-muted">
                        {hasFunction('customer.activate')
                          ? blockingRestrictions.length > 0
                            ? blockingRestrictions.includes('CONFIGURATION_REVIEW')
                              ? // ISSUE #85: a supported action exists on this page, so this card names
                                // it instead of calling the block a platform limitation. Which control
                                // can run it depends on the operator's own permission, and the
                                // recovery card below reports what is still missing.
                                `Next action: open Configuration recovery below. ${
                                  hasFunction('customer.manage_classes') &&
                                  !principal?.readOnlyPrincipal
                                    ? 'Run the recheck there once it reports the configuration is complete; it clears only this restriction.'
                                    : 'Running that recheck needs the customer.manage_classes permission, which your role does not hold — ask an operator who has it.'
                                } ${CONFIGURATION_REVIEW_REMEDY}`
                              : 'Next action: none here. This card has no control to lift a restriction. Recording an eligibility decision is a separate governance act and is not offered from this read-only card.'
                            : 'Next action: nothing is required. Recording an eligibility decision is optional, and this read-only card does not offer it.'
                          : `Next action: none available to you. ${
                              blockingRestrictions.includes('CONFIGURATION_REVIEW')
                                ? // The operator cannot run the recheck, but the control exists and the
                                  // permission it needs is a specific, findable one. Saying only "none
                                  // available to you" would hide that this case has a supported route.
                                  'Configuration recovery below runs the recheck that clears this restriction; it needs the customer.manage_classes permission, which your role does not hold — ask an operator who has it.'
                                : blockingRestrictions.length > 0
                                  ? // Some other restriction is in force. Naming its owner is as far as
                                    // this read-only card can honestly go.
                                    `The active ${blockingRestrictions.join(' + ')} restriction is lifted by the team that owns it; this read-only summary stores no control that changes one.`
                                  : customer.status === 'ACTIVE'
                                    ? // No restriction is in force, so this card must not imply one is
                                      // waiting to be cleared — but it must not deny the gate's block
                                      // either, because the gate answers a different question. Point at
                                      // the section by the name it carries on screen: "the transaction
                                      // card above" is not a heading the operator can find.
                                      'No restriction is blocking this customer. If transactions are still blocked, Transaction access in the registration review below holds the reason, and this read-only summary cannot change it.'
                                    : 'Lifting a restriction and recording a decision both need the customer.activate permission, which your role does not hold.'
                            }`}
                      </p>
                    </>
                  )}
                </article>

                <p className="cm-policy-note cm-policy-note--warning">
                  <strong>No automatic Tier 3 upgrade.</strong> Readiness factors are evidence
                  signals. No tier or eligibility decision is inferred.
                </p>
                {/* C02 cross-link from the readiness card into the Address evidence tab. */}
                <div className="cm-inline-action">
                  <button
                    className="cm-button cm-button-secondary"
                    type="button"
                    onClick={() => requestTab('proof')}
                  >
                    Inspect address evidence
                  </button>
                </div>
              </div>

              {customer.status !== 'DRAFT' && (
                <article
                  className="cm-card cm-wallet-context"
                  aria-label="Wallet & service context"
                >
                  <div className="cm-card-heading">
                    <div>
                      <p className="cm-eyebrow">WALLET</p>
                      <h2>Wallet &amp; service context</h2>
                    </div>
                  </div>
                  {!hasFunction('customer.view_wallets') ? (
                    <p className="cm-muted">
                      Wallet balances are restricted to authorized wallet viewers.
                    </p>
                  ) : awaitingOverview ? (
                    <p className="cm-muted">Loading ledger balances…</p>
                  ) : !walletsAvailable ? (
                    <p className="cm-muted" role="status">
                      Wallet balance is unavailable.
                    </p>
                  ) : walletItems.length === 0 ? (
                    <p className="cm-muted">No wallet is recorded for this customer.</p>
                  ) : (
                    <dl className="cm-detail-grid cm-wallet-context-rows">
                      {walletItems.map((wallet) => (
                        <div key={wallet.id}>
                          <dt>{wallet.currency} wallet balance</dt>
                          <dd>
                            {visibleOverview?.balances[wallet.id]?.value
                              ? formatMinorAmount(
                                  visibleOverview.balances[wallet.id].value!.balanceMinor,
                                  visibleOverview.balances[wallet.id].value!.currency,
                                )
                              : 'Balance unavailable'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </article>
              )}
            </div>

            <div className="cm-overview-column cm-overview-column--full">
              <article className="cm-card">
                <div className="cm-card-heading">
                  <div>
                    <p className="cm-eyebrow">KYC</p>
                    <h2>Verification summary</h2>
                  </div>
                </div>
                <p className="cm-large-value">{plainWords(customer.kycLevel)}</p>
                <p className="cm-supporting-text">
                  Current KYC state: <strong>{plainWords(customer.kycStatus)}</strong>
                </p>
                {!hasFunction('kyc.view') && (
                  <p className="cm-muted">
                    Assessment details are restricted to authorized KYC roles.
                  </p>
                )}
                {onNavigate && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    {(hasFunction('kyc.view') ||
                      hasFunction('kyc.review') ||
                      hasFunction('kyc.approve') ||
                      hasFunction('kyc.reject')) && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => onNavigate('kycQueue', customer.id)}
                      >
                        Open KYC review →
                      </button>
                    )}
                    {hasFunction('compliance.manage_case') && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => onNavigate('complianceCases', customer.id)}
                      >
                        Compliance cases →
                      </button>
                    )}
                    {hasFunction('risk_fraud.manage_fraud_case') && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => onNavigate('fraudCases', customer.id)}
                      >
                        Fraud cases →
                      </button>
                    )}
                    {hasFunction('customer.manage_support_case') && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => onNavigate('support', customer.id)}
                      >
                        Support tickets →
                      </button>
                    )}
                  </div>
                )}
              </article>

              {hasFunction('customer.view') && (
                <CustomerClassAssignmentPanel
                  customerId={customer.id}
                  canManage={
                    hasFunction('customer.manage_classes') && !principal?.readOnlyPrincipal
                  }
                  // A class switch changes what the registration review must report for the same
                  // customer, so both panels refresh together instead of drifting apart.
                  onClassChanged={() => setOverviewReloadVersion((version) => version + 1)}
                />
              )}

              {hasFunction('customer.view') && (
                <CustomerConfigurationRecoveryPanel
                  customerId={customer.id}
                  // Same authority the write itself requires: `customer.manage_classes`, and never a
                  // read-only principal. The card states the requirement when it is not held rather
                  // than hiding, so an operator can see there IS a supported action, and who can run it.
                  canRecover={
                    hasFunction('customer.manage_classes') && !principal?.readOnlyPrincipal
                  }
                  // The gate's own live answer, handed over as data. The card only displays it, so a
                  // post-clear "still blocked" sentence quotes the server instead of guessing a cause.
                  transactionAccess={
                    registrationReview
                      ? {
                          outcome: transactionAccess(registrationReview).outcome,
                          reason: gateReason(registrationReview),
                        }
                      : null
                  }
                  // Named, not interpreted: the same labels the readiness card below prints, so the
                  // post-clear note and that card cannot disagree about what is still missing.
                  outstandingRequirements={(registrationReview?.requirements ?? [])
                    .filter((requirement) => requirement.state !== 'MET')
                    .filter((requirement) => requirement.code !== 'commercial_configuration')
                    .map((requirement) => requirement.label)}
                  // Clearing the restriction changes what the readiness review and the operating card
                  // report for this customer, so all three re-read together.
                  onRecovered={() => setOverviewReloadVersion((version) => version + 1)}
                />
              )}

              <CustomerTier3ReadinessPanel
                customerType={customer.type}
                customerStatus={customer.status}
                phoneVerified={phone ? Boolean(phone.activationGate?.verifiedPrimaryPhone) : null}
                kycLevel={customer.kycLevel}
                kycStatus={customer.kycStatus}
                financialEligibility={eligibility?.status ?? null}
                signalsLoading={awaitingOverview}
              />

              {hasFunction('customer.view') && (
                <CustomerRegistrationReviewPanel
                  review={registrationReview}
                  loading={awaitingOverview}
                  canGovernActivation={hasFunction('customer.activate')}
                  canRecoverConfiguration={
                    hasFunction('customer.manage_classes') && !principal?.readOnlyPrincipal
                  }
                  error={
                    !awaitingOverview && !registrationReview
                      ? 'Registration review is unavailable for this customer.'
                      : null
                  }
                />
              )}

              <CustomerNotificationPanel
                customer={customer}
                canViewHistory={hasFunction('notification.view_deliveries')}
              />
            </div>
          </div>
        </section>
      ) : activeTab === 'personal' ? (
        <section
          id="customer-personal-panel"
          role="tabpanel"
          aria-labelledby="customer-personal-tab"
          className="cm-workspace-content"
        >
          <CustomerPersonalInformationPanel
            customerId={customer.id}
            customerType={customer.type}
            customerReference={customer.reference}
            onGuardChange={reportPersonalGuard}
            onProfileUpdated={(profile) =>
              onCustomerUpdated({
                ...customer,
                displayName: profile.displayName,
                legalName: profile.legalName,
              })
            }
            onVerificationUpdated={() => setOverviewReloadVersion((version) => version + 1)}
          />
        </section>
      ) : activeTab === 'proof' ? (
        <section
          id="customer-proof-address-panel"
          role="tabpanel"
          aria-labelledby="customer-proof-address-tab"
          className="cm-workspace-content"
        >
          <CustomerProofOfAddressPanel
            customerId={customer.id}
            onGuardChange={reportProofGuard}
            customerType={customer.type}
            customerStatus={customer.status}
            phoneVerified={phone ? Boolean(phone.activationGate?.verifiedPrimaryPhone) : null}
            kycLevel={customer.kycLevel}
            kycStatus={customer.kycStatus}
            financialEligibility={eligibility?.status ?? null}
            signalsLoading={awaitingOverview}
          />
        </section>
      ) : activeTab === 'wallets' ? (
        <section
          id="customer-wallets-panel"
          role="tabpanel"
          aria-labelledby="customer-wallets-tab"
          className="cm-workspace-content"
        >
          <div className="cm-overview-grid">
            <article className="cm-card cm-card-wide">
              <div className="cm-card-heading">
                <div>
                  <p className="cm-eyebrow">WALLET</p>
                  <h2>Wallet summary</h2>
                </div>
                {hasFunction('customer.view_wallets') && !awaitingOverview && walletsAvailable && (
                  <span className="cm-chip">{walletCountLabel}</span>
                )}
              </div>
              {!hasFunction('customer.view_wallets') ? (
                <p className="cm-muted">
                  Wallet information is restricted to authorized wallet viewers.
                </p>
              ) : awaitingOverview ? (
                <p className="cm-muted">Loading ledger balances…</p>
              ) : !walletsAvailable ? (
                <p className="cm-muted" role="status">
                  Wallet information is unavailable.
                </p>
              ) : walletItems.length === 0 ? (
                <p className="cm-empty-state">
                  No financial wallets are recorded for this customer.
                </p>
              ) : (
                <div className="cm-wallet-grid">
                  {walletItems.map((wallet) => {
                    const balanceResult = visibleOverview?.balances[wallet.id];
                    return (
                      <div className="cm-wallet-item" key={wallet.id}>
                        <div>
                          <span className="cm-wallet-currency">{wallet.currency}</span>
                          <span className="cm-secondary-line">{plainWords(wallet.status)}</span>
                        </div>
                        <strong>
                          {balanceResult?.value
                            ? formatMinorAmount(
                                balanceResult.value.balanceMinor,
                                balanceResult.value.currency,
                              )
                            : 'Balance unavailable'}
                        </strong>
                        {balanceResult?.value && (
                          <span className="cm-secondary-line">Ledger-derived balance</span>
                        )}
                        <button
                          type="button"
                          className="cm-button cm-button-secondary cm-wallet-detail-button"
                          aria-label={`View ${wallet.currency} wallet details`}
                          onClick={() => setSelectedWalletId(wallet.id)}
                        >
                          View details
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </article>

            {hasFunction('limit.view') && <CustomerAllowancePanel customerId={customer.id} />}

            <article className="cm-card" aria-label="Balance meaning">
              <div className="cm-card-heading">
                <div>
                  <p className="cm-eyebrow">BALANCE MEANING</p>
                  <h2>What this balance is</h2>
                </div>
              </div>
              <p className="cm-muted">
                A wallet balance is the customer’s own stored value. It is{' '}
                <strong>not a credit facility</strong> and does not represent money the platform is
                owed.
              </p>
              <p className="cm-muted">
                Available or reserved amounts are shown only when the service supplies them. A
                missing value is <strong>unavailable, not ₦0.00</strong>.
              </p>
            </article>
          </div>
        </section>
      ) : activeTab === 'activity' ? (
        <section
          id="customer-activity-panel"
          role="tabpanel"
          aria-labelledby="customer-activity-tab"
          className="cm-workspace-content"
        >
          <div className="cm-overview-grid">
            <article className="cm-card cm-card-wide">
              <div className="cm-card-heading">
                <div>
                  <p className="cm-eyebrow">ACTIVITY</p>
                  <h2>Recorded activity</h2>
                </div>
                {hasFunction('customer.view_transactions') && onNavigate && (
                  <button
                    className="cm-text-button"
                    type="button"
                    onClick={() => onNavigate('transfers', customer.id)}
                  >
                    Open transaction workspace →
                  </button>
                )}
              </div>
              {!hasFunction('customer.view_transactions') ? (
                <p className="cm-muted">
                  Transaction history is restricted to authorized transaction viewers.
                </p>
              ) : awaitingOverview ? (
                <p className="cm-muted">Loading recent transactions…</p>
              ) : !transactionsAvailable ? (
                <p className="cm-muted" role="status">
                  Recent transactions are unavailable.
                </p>
              ) : transactionItems.length === 0 ? (
                <p className="cm-empty-state">No recent transactions are available.</p>
              ) : (
                <>
                  <div className="cm-activity-toolbar">
                    <label className="cm-activity-search">
                      <span className="cm-visually-hidden">Search returned customer records</span>
                      <input
                        type="search"
                        placeholder="Search returned customer records"
                        value={activitySearch}
                        onChange={(event) => setActivitySearch(event.target.value)}
                      />
                    </label>
                    <label className="cm-activity-filter">
                      <span className="cm-visually-hidden">Filter returned records by type</span>
                      <select
                        aria-label="Filter returned records by type"
                        value={
                          activityType === 'ALL' ||
                          transactionItems.some((item) => item.type === activityType)
                            ? activityType
                            : 'ALL'
                        }
                        onChange={(event) => setActivityType(event.target.value)}
                      >
                        <option value="ALL">All supported types</option>
                        {Array.from(new Set(transactionItems.map((item) => item.type))).map(
                          (type) => (
                            <option key={type} value={type}>
                              {type.replace(/_/g, ' ')}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <span className="cm-activity-page" aria-label="Loaded page">
                      Current page · 1
                    </span>
                  </div>
                  {visibleActivityItems.length === 0 ? (
                    <p className="cm-empty-state" role="status">
                      No returned record matches this search or type filter. Records outside the
                      returned page are not searched.
                    </p>
                  ) : (
                    <div className="cm-activity-table-wrap">
                      <table className="cm-activity-table">
                        <thead>
                          <tr>
                            <th scope="col">Reference / time</th>
                            <th scope="col">Type</th>
                            <th scope="col">Amount</th>
                            <th scope="col">State</th>
                            <th scope="col">
                              <span className="cm-visually-hidden">Action</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleActivityItems.map((transaction) => (
                            <tr key={transaction.id}>
                              <td>
                                <strong>{transactionReference(transaction)}</strong>
                                <span className="cm-secondary-line">
                                  {formatDateTime(transaction.createdAt)} ·{' '}
                                  {plainWords(transaction.direction)}
                                </span>
                                {safeCounterpartyLabel(transaction.counterparty) && (
                                  <span className="cm-secondary-line">
                                    Counterparty: {safeCounterpartyLabel(transaction.counterparty)}
                                  </span>
                                )}
                              </td>
                              <td>{plainWords(transaction.type)}</td>
                              <td className="cm-activity-amount">
                                {formatMinorAmount(transaction.amountMinor, transaction.currency)}
                              </td>
                              <td>
                                <span
                                  className={`cm-status cm-status-${movementTone(transaction.status)}`}
                                >
                                  {plainWords(transaction.status)}
                                </span>
                              </td>
                              <td>
                                <button
                                  className="cm-button cm-button-secondary"
                                  type="button"
                                  disabled={!onNavigate}
                                  onClick={() => onNavigate?.('transfers', customer.id)}
                                >
                                  Inspect
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="cm-policy-note" role="note">
                    <strong>Use the returned record</strong>
                    Search and filters apply only to the customer records returned on this page. Do
                    not imply a global transaction search or unsupported date filtering. The
                    customer context is preserved on the return path.
                  </div>
                </>
              )}
            </article>
          </div>
        </section>
      ) : activeTab === 'institutions' ? (
        <section
          id="customer-institutions-panel"
          role="tabpanel"
          aria-labelledby="customer-institutions-tab"
          className="cm-workspace-content"
        >
          <CustomerInstitutionPanel
            customerId={customer.id}
            onManageEnrolment={onOpenInstitutionWorkspace}
          />
        </section>
      ) : (
        <section
          id="customer-access-panel"
          role="tabpanel"
          aria-labelledby="customer-access-tab"
          className="cm-workspace-content"
        >
          <div className="cm-overview-grid">
            {/* C09 — Investigate access safely; never expose or set a customer's transaction PIN. */}
            <article className="cm-card" aria-label="Customer access">
              <div className="cm-card-heading">
                <div>
                  <p className="cm-eyebrow">ACCESS</p>
                  <h2>Customer access</h2>
                </div>
              </div>
              <dl className="cm-detail-grid">
                <div>
                  <dt>Account</dt>
                  <dd>{CUSTOMER_STATUSES[customer.status] ?? customer.status}</dd>
                </div>
                <div>
                  <dt>Phone verification</dt>
                  <dd>
                    {phone?.activationGate?.verifiedPrimaryPhone
                      ? 'Verified'
                      : phone
                        ? 'Not verified'
                        : hasFunction('customer.view')
                          ? 'Unavailable'
                          : 'Restricted'}
                  </dd>
                </div>
              </dl>
              <p className="cm-policy-note cm-policy-note-warning" role="note">
                <strong>Credential issuance remains unavailable.</strong> Customer sign-in and
                transaction credentials are not issued or reset from this workspace, and staff never
                see or set a customer’s transaction PIN.
              </p>
              <details className="cm-technical-details">
                <summary>Technical identifiers &amp; request context</summary>
                <dl>
                  <div>
                    <dt>Customer ID</dt>
                    <dd>
                      <code>{customer.id}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Reference</dt>
                    <dd>
                      <code>{maskCustomerReference(customer.reference)}</code>
                    </dd>
                  </div>
                </dl>
              </details>
            </article>
            <article className="cm-card" aria-label="Servicing actions">
              <div className="cm-card-heading">
                <div>
                  <p className="cm-eyebrow">SERVICING</p>
                  <h2>Servicing actions</h2>
                </div>
              </div>
              {onNavigate && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {hasFunction('customer.manage_support_case') && (
                    <button
                      className="cm-button cm-button-secondary"
                      type="button"
                      onClick={() => onNavigate('support', customer.id)}
                    >
                      Open customer support
                    </button>
                  )}
                </div>
              )}
              {hasFunction('customer.suspend') && !principal?.readOnlyPrincipal && (
                <div style={{ marginTop: 10 }}>
                  <button
                    className="cm-button cm-button-secondary"
                    type="button"
                    disabled={statusUnconfirmed || customer.status !== 'ACTIVE'}
                    onClick={() => setPendingStatus('SUSPENDED')}
                  >
                    Review account suspension
                  </button>
                </div>
              )}
              {availableStatusActions.length === 0 && (
                <p className="cm-muted">No lifecycle action is available in this session.</p>
              )}
              <p className="cm-muted" style={{ marginTop: 10 }}>
                Lifecycle changes require their own current authority and explicit effect review.
                Staff never see or choose the customer PIN.
              </p>
            </article>
          </div>
        </section>
      )}

      {selectedWallet &&
        activeTab === 'wallets' &&
        !awaitingOverview &&
        hasFunction('customer.view_wallets') && (
          <WorkspaceDrawer
            label="Wallet details"
            className="cm-wallet-drawer"
            onDismiss={() => setSelectedWalletId(null)}
          >
            <header>
              <div>
                <p className="cm-eyebrow">CUSTOMER WALLET</p>
                <h2>{selectedWallet.currency} wallet</h2>
              </div>
              <button
                className="cm-button cm-button-secondary"
                type="button"
                onClick={() => setSelectedWalletId(null)}
              >
                Close
              </button>
            </header>
            <div className="cm-wallet-drawer__body">
              <p>Read-only wallet information for this customer.</p>
              <dl>
                <dt>Wallet ID</dt>
                <dd>{maskWalletIdentifier(selectedWallet.id)}</dd>
                <dt>Currency</dt>
                <dd>{selectedWallet.currency}</dd>
                <dt>Status</dt>
                <dd>{plainWords(selectedWallet.status)}</dd>
                <dt>Ledger-derived balance</dt>
                <dd>
                  {visibleOverview?.balances[selectedWallet.id]?.value
                    ? formatMinorAmount(
                        visibleOverview.balances[selectedWallet.id].value!.balanceMinor,
                        visibleOverview.balances[selectedWallet.id].value!.currency,
                      )
                    : 'Balance unavailable'}
                </dd>
              </dl>
              <WalletStatementPanel
                customerId={customer.id}
                walletId={selectedWallet.id}
                currency={selectedWallet.currency}
              />
            </div>
          </WorkspaceDrawer>
        )}

      {pendingExit && (
        <div className="cm-modal-backdrop" role="presentation">
          <section
            ref={exitDialogRef}
            tabIndex={-1}
            className="cm-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cm-personal-exit-title"
          >
            <h2 id="cm-personal-exit-title">
              Leave{' '}
              {activeTab === 'proof'
                ? 'Proof of Address'
                : activeTab === 'personal'
                  ? 'personal information'
                  : 'customer review'}
              ?
            </h2>
            <p>
              Leaving discards the local draft, any one-time proof or upload retry key, and local
              uncertain-outcome locks. An earlier action may already have occurred. Inspect current
              records and audit history before acting again.
            </p>
            <div className="cm-actions-row">
              <button
                type="button"
                className="cm-button cm-button-secondary"
                onClick={() => setPendingExit(null)}
              >
                Keep working
              </button>
              <button
                type="button"
                className="cm-button cm-button-danger"
                onClick={() => {
                  const destination = pendingExit;
                  setPendingExit(null);
                  if (activeTab === 'proof') reportProofGuard(false, false);
                  else reportPersonalGuard(false, false);
                  if (destination === 'back') onBack();
                  else setActiveTab(destination);
                }}
              >
                Discard and leave
              </button>
            </div>
          </section>
        </div>
      )}
      {pendingStatus && (
        <div className="cm-modal-backdrop" role="presentation">
          <section
            ref={dialogRef}
            tabIndex={-1}
            className="cm-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cm-confirm-title"
          >
            <p className="cm-eyebrow">LIFECYCLE CHANGE</p>
            <h2 id="cm-confirm-title">
              {pendingStatus === 'SUSPENDED'
                ? 'Review account suspension'
                : pendingStatus === 'CLOSED'
                  ? 'Review customer closure'
                  : customer.status === 'SUSPENDED'
                    ? 'Review account reactivation'
                    : 'Review account activation'}
            </h2>
            <p>
              Change <strong>{customerName}</strong> from {plainWords(customer.status)} to{' '}
              {plainWords(pendingStatus)}?
            </p>
            {/*
              Approved frame C17 — Review account suspension. The frame's load-bearing content is
              the EXACT EFFECT of the lifecycle decision stated before the operator confirms, not
              just who is being changed: a lifecycle decision has a different effect from editing a
              profile. Each sentence names that effect without implying a refund, reversal or
              deletion the endpoint does not perform.
            */}
            <div className="cm-confirm-effect" data-testid="cm-lifecycle-effect">
              <dl>
                <div>
                  <dt>Current status</dt>
                  <dd>{CUSTOMER_STATUSES[customer.status] ?? customer.status}</dd>
                </div>
                <div>
                  <dt>Requested status</dt>
                  <dd>{CUSTOMER_STATUSES[pendingStatus] ?? pendingStatus}</dd>
                </div>
              </dl>
              <p className="cm-confirm-note">
                <strong>Confirm the consequence.</strong>{' '}
                {pendingStatus === 'SUSPENDED'
                  ? 'Suspension restricts what this customer can do until the account is reactivated. It is not a refund, reversal or deletion.'
                  : pendingStatus === 'CLOSED'
                    ? 'Closing the customer is a lifecycle decision. It does not reverse transactions, refund balances or delete records.'
                    : pendingStatus === 'ACTIVE'
                      ? customer.status === 'SUSPENDED'
                        ? 'Reactivation restores the customer to ACTIVE within their existing configuration; it does not change KYC, class or limits.'
                        : 'Activation moves the customer to ACTIVE within their existing configuration; it does not change KYC, class or limits.'
                      : 'This lifecycle change affects whether the customer may operate, not their stored profile.'}
              </p>
            </div>
            {pendingStatus === 'ACTIVE' && (
              <p className="cm-confirm-note">
                Activation requires a verified primary phone, approved KYC evidence and configured
                fees and limits. It creates no wallet and no customer sign-in or transaction
                credentials; those belong to the customer’s own claim.
                {phone && !phone.activationGate.verifiedPrimaryPhone && (
                  <strong data-testid="b02-confirm-phone-missing">
                    {' '}
                    This customer has no verified primary phone yet, so activation will be refused.
                  </strong>
                )}
                {registrationReview && !registrationReview.activatable && (
                  <>
                    {' '}
                    <strong>
                      The registration review below reports outstanding requirements; activation
                      will be refused until they are resolved.
                    </strong>
                  </>
                )}
              </p>
            )}
            {actionError && (
              <div className="cm-error" role="alert">
                {actionError}
              </div>
            )}
            <div className="cm-actions-row">
              <button
                className="cm-button cm-button-secondary"
                type="button"
                disabled={isUpdatingStatus}
                onClick={() => setPendingStatus(null)}
              >
                Cancel
              </button>
              <button
                className="cm-button cm-button-primary"
                type="button"
                disabled={isUpdatingStatus || statusUnconfirmed}
                onClick={confirmStatusChange}
              >
                {isUpdatingStatus ? 'Updating…' : 'Confirm change'}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
};

function safeCounterpartyLabel(counterparty: unknown): string | null {
  if (!counterparty || typeof counterparty !== 'object') return null;
  const value = counterparty as Record<string, unknown>;
  if (typeof value.maskedContact === 'string') return value.maskedContact;
  const candidate = [
    value.phone,
    value.phoneNumber,
    value.contactValue,
    value.receivingNumber,
    value.beneficiaryPhone,
    value.accountNumber,
  ].find((entry) => typeof entry === 'string');
  return typeof candidate === 'string' ? maskContactValue(candidate) : null;
}

interface CustomerNotificationHistoryItem {
  deliveryId: string;
  sender: string;
  sentAt: string | Date;
  channel: 'SMS';
  status: string;
  outcome: string;
  initialOutcome: string | null;
  simulated: boolean;
  handsetReceipt: 'DELIVERED' | 'NOT_CONFIRMED';
  message: string;
}

interface CustomerNotificationWorkspaceData {
  customerId: string;
  canSend: boolean;
  sms: {
    available: boolean;
    reason: string | null;
    destinationMasked: string | null;
    deliveryMode: 'SIMULATED' | 'PROVIDER' | 'UNAVAILABLE';
    simulated: boolean;
  };
  push: { available: false; reason: string };
  inApp: { available: false; reason: string };
  history: {
    data: CustomerNotificationHistoryItem[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  };
}

interface CustomerNotificationPreview {
  previewId: string;
  customerId: string;
  channel: 'SMS';
  destinationMasked: string;
  message: string;
  deliveryMode: 'SIMULATED' | 'PROVIDER';
  simulated: boolean;
  expiresAt: string;
}

interface CustomerNotificationSendResult {
  deliveryId: string;
  customerId: string;
  channel: 'SMS';
  status: string;
  outcome: string;
  simulated: boolean;
  handsetReceipt: 'DELIVERED' | 'NOT_CONFIRMED';
  createdAt: string | Date;
  sentAt: string | Date | null;
  failedAt: string | Date | null;
  alreadyConfirmed: boolean;
}

const notificationOutcomeLabel = (outcome: string): string => {
  const labels: Record<string, string> = {
    PENDING: 'Pending',
    SIMULATED: 'Simulated',
    PROVIDER_ACCEPTED: 'Provider accepted',
    FAILED: 'Failed',
    SKIPPED: 'Not sent',
    UNKNOWN: 'Outcome unknown',
    DEAD: 'Stopped after retries',
  };
  return labels[outcome] ?? outcome.replace(/_/g, ' ');
};

/**
 * N14 — the customer message result is verified state only when the
 * workspace, preview and send receipt all belong to this customer and
 * agree with each other. A simulated send must never read as handset
 * receipt, and a preview for another customer/message/mode must never be
 * confirmable from this panel.
 */
function validNotificationOutcomeFields(record: Record<string, unknown>): boolean {
  return Boolean(
    isSingleToken(record.status) &&
      isSingleToken(record.outcome) &&
      typeof record.simulated === 'boolean' &&
      ['DELIVERED', 'NOT_CONFIRMED'].includes(record.handsetReceipt as string) &&
      (!record.simulated || record.handsetReceipt === 'NOT_CONFIRMED') &&
      (record.handsetReceipt !== 'DELIVERED' ||
        !['FAILED', 'UNKNOWN', 'SKIPPED', 'SIMULATED', 'DEAD'].includes(record.outcome as string)),
  );
}

export function validCustomerNotificationWorkspace(
  value: unknown,
  customerId: string,
): value is CustomerNotificationWorkspaceData {
  if (!isPlainRecord(value) || value.customerId !== customerId) return false;
  if (typeof value.canSend !== 'boolean' || !isPlainRecord(value.sms)) return false;
  const sms = value.sms;
  if (
    typeof sms.available !== 'boolean' ||
    !(sms.reason == null || isNonBlankText(sms.reason)) ||
    !(sms.destinationMasked == null || isNonBlankText(sms.destinationMasked)) ||
    !['SIMULATED', 'PROVIDER', 'UNAVAILABLE'].includes(sms.deliveryMode as string) ||
    typeof sms.simulated !== 'boolean' ||
    sms.simulated !== (sms.deliveryMode === 'SIMULATED') ||
    (sms.available &&
      (sms.deliveryMode === 'UNAVAILABLE' || !isNonBlankText(sms.destinationMasked)))
  )
    return false;
  for (const channel of [value.push, value.inApp]) {
    if (!isPlainRecord(channel) || channel.available !== false || !isNonBlankText(channel.reason))
      return false;
  }
  if (!isPlainRecord(value.history) || !Array.isArray(value.history.data)) return false;
  const history = value.history as Record<string, unknown> & { data: unknown[] };
  const counts = [history.page, history.limit, history.total, history.totalPages];
  if (
    !counts.every(
      (count) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0,
    ) ||
    (history.page as number) < 1 ||
    (history.limit as number) < 1 ||
    history.data.length > (history.limit as number) ||
    history.data.length > (history.total as number) ||
    ((history.total as number) === 0 && (history.totalPages as number) > 1) ||
    ((history.total as number) > 0 &&
      ((history.totalPages as number) < 1 ||
        (history.page as number) > (history.totalPages as number))) ||
    typeof history.hasNextPage !== 'boolean' ||
    history.hasNextPage !== (history.page as number) < (history.totalPages as number)
  )
    return false;
  const deliveryIds = new Set<string>();
  for (const item of history.data) {
    if (!isPlainRecord(item)) return false;
    if (!isSingleToken(item.deliveryId) || deliveryIds.has(item.deliveryId)) return false;
    deliveryIds.add(item.deliveryId);
    if (
      !isNonBlankText(item.sender) ||
      !isVerifiedTimestamp(item.sentAt) ||
      item.channel !== 'SMS' ||
      !validNotificationOutcomeFields(item) ||
      !(item.initialOutcome == null || isSingleToken(item.initialOutcome)) ||
      !isNonBlankText(item.message)
    )
      return false;
  }
  return true;
}

export function validCustomerNotificationPreview(
  value: unknown,
  customerId: string,
  message: string,
  workspace?: CustomerNotificationWorkspaceData | null,
): value is CustomerNotificationPreview {
  if (!isPlainRecord(value) || value.customerId !== customerId) return false;
  if (
    !isSingleToken(value.previewId) ||
    value.channel !== 'SMS' ||
    !isNonBlankText(value.destinationMasked) ||
    value.message !== message ||
    !['SIMULATED', 'PROVIDER'].includes(value.deliveryMode as string) ||
    typeof value.simulated !== 'boolean' ||
    value.simulated !== (value.deliveryMode === 'SIMULATED') ||
    !isVerifiedTimestamp(value.expiresAt)
  )
    return false;
  if (
    workspace &&
    (value.deliveryMode !== workspace.sms.deliveryMode ||
      value.simulated !== workspace.sms.simulated ||
      value.destinationMasked !== workspace.sms.destinationMasked)
  )
    return false;
  return true;
}

export function validCustomerNotificationSendResult(
  value: unknown,
  customerId: string,
  preview?: CustomerNotificationPreview | null,
): value is CustomerNotificationSendResult {
  if (!isPlainRecord(value) || value.customerId !== customerId) return false;
  if (
    !isSingleToken(value.deliveryId) ||
    value.channel !== 'SMS' ||
    !validNotificationOutcomeFields(value) ||
    !isVerifiedTimestamp(value.createdAt) ||
    ('sentAt' in value && value.sentAt != null && !isVerifiedTimestamp(value.sentAt)) ||
    ('failedAt' in value && value.failedAt != null && !isVerifiedTimestamp(value.failedAt)) ||
    ('alreadyConfirmed' in value && typeof value.alreadyConfirmed !== 'boolean')
  )
    return false;
  if (preview && value.simulated !== preview.simulated) return false;
  return true;
}

const CustomerNotificationPanel: React.FC<{
  customer: DirectoryCustomer;
  canViewHistory: boolean;
}> = ({ customer, canViewHistory }) => {
  const [workspace, setWorkspace] = useState<CustomerNotificationWorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CustomerNotificationPreview | null>(null);
  const [result, setResult] = useState<CustomerNotificationSendResult | null>(null);

  const endpoint = `/internal/customers/${encodeURIComponent(customer.id)}/notifications`;
  const customerName =
    customer.displayName?.trim() || customer.legalName?.trim() || 'Selected customer';

  const loadWorkspace = useCallback(async () => {
    if (!canViewHistory) {
      setLoading(false);
      setPageError(null);
      setWorkspace(null);
      return;
    }
    setLoading(true);
    setPageError(null);
    try {
      const data = await ApiClient.get<unknown>(endpoint);
      if (!validCustomerNotificationWorkspace(data, customer.id)) {
        throw new Error('The notification history did not match this customer.');
      }
      setWorkspace(data);
    } catch {
      setPageError('Notification availability and history could not be loaded.');
      setWorkspace(null);
    } finally {
      setLoading(false);
    }
  }, [canViewHistory, customer.id, endpoint]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const createPreview = async () => {
    setBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const created = await ApiClient.post<unknown>(`${endpoint}/previews`, {
        message: draft,
      });
      if (!validCustomerNotificationPreview(created, customer.id, draft, workspace)) {
        throw new Error('The message preview could not be verified for this customer.');
      }
      setPreview(created);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'The message preview could not be created.',
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmPreview = async () => {
    if (!preview) return;
    setBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const sent = await ApiClient.post<unknown>(
        `${endpoint}/previews/${encodeURIComponent(preview.previewId)}/confirm`,
        {},
        { idempotencyKey: preview.previewId },
      );
      // An unverified receipt is not a saved send record; the preview is
      // kept so the duplicate-safe retry path remains available.
      if (!validCustomerNotificationSendResult(sent, customer.id, preview)) {
        throw new Error('The send result could not be verified for this customer.');
      }
      setResult(sent);
      setPreview(null);
      setComposing(false);
      setDraft('');
      await loadWorkspace();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? `${error.message} You can retry this same preview; confirmation is duplicate-safe.`
          : 'The send could not be confirmed. Retrying the same preview will not create a second delivery.',
      );
    } finally {
      setBusy(false);
    }
  };

  const resultMessage = result
    ? result.simulated
      ? 'Console simulation completed. No SMS was sent to a handset; handset receipt is not confirmed.'
      : result.outcome === 'PROVIDER_ACCEPTED'
        ? 'The provider accepted the SMS request. Handset receipt is not confirmed.'
        : result.outcome === 'FAILED'
          ? 'The provider reported a failed delivery. Check this history before taking another action.'
          : result.outcome === 'UNKNOWN'
            ? 'The delivery outcome is unknown. Do not create another message until this attempt is reconciled.'
            : `Delivery outcome: ${notificationOutcomeLabel(result.outcome)}.`
    : null;

  return (
    <section
      className="cm-card cm-card-wide cm-notification-card"
      aria-labelledby={`c360-notifications-title-${customer.id}`}
      data-testid="customer-notification-panel"
    >
      <div className="cm-card-heading">
        <div>
          <p className="cm-eyebrow">CUSTOMER COMMUNICATION</p>
          <h2 id={`c360-notifications-title-${customer.id}`}>Notifications</h2>
        </div>
        {workspace?.sms.deliveryMode === 'SIMULATED' ? (
          <span className="cm-notification-mode cm-notification-mode-simulated">
            Simulation only
          </span>
        ) : workspace?.sms.deliveryMode === 'PROVIDER' ? (
          <span className="cm-notification-mode cm-notification-mode-provider">SMS provider</span>
        ) : null}
      </div>

      {!canViewHistory ? (
        <p className="cm-notification-permission-note" role="note">
          Notification availability and history are restricted to authorized roles.
        </p>
      ) : null}
      {canViewHistory && loading ? (
        <p className="cm-muted">Loading notification availability…</p>
      ) : null}
      {canViewHistory && pageError ? (
        <p className="cm-notification-error" role="alert">
          {pageError}
        </p>
      ) : null}
      {canViewHistory && workspace ? (
        <>
          <div className="cm-notification-channels" aria-label="Available notification channels">
            <div className="cm-notification-channel">
              <span>SMS text message</span>
              <strong>
                {workspace.sms.available
                  ? workspace.sms.simulated
                    ? 'Ready · simulated'
                    : 'Ready · provider'
                  : 'Unavailable'}
              </strong>
              {workspace.sms.destinationMasked ? (
                <small>Verified phone {workspace.sms.destinationMasked}</small>
              ) : null}
              {!workspace.sms.available && workspace.sms.reason ? (
                <small>{workspace.sms.reason}</small>
              ) : null}
            </div>
            <div className="cm-notification-channel is-unavailable">
              <span>Phone push</span>
              <strong>Unavailable</strong>
              <small>{workspace.push.reason}</small>
            </div>
            <div className="cm-notification-channel is-unavailable">
              <span>In-app inbox</span>
              <strong>Unavailable</strong>
              <small>{workspace.inApp.reason}</small>
            </div>
          </div>

          {!workspace.canSend ? (
            <p className="cm-notification-permission-note">
              Your role can view notification history but does not have the one-to-one customer send
              permission.
            </p>
          ) : null}

          {resultMessage ? (
            <p
              className="cm-notification-result"
              role="status"
              data-testid="customer-notification-result"
            >
              {resultMessage}{' '}
              {result?.handsetReceipt === 'DELIVERED'
                ? 'Handset receipt: confirmed.'
                : 'Handset receipt: not confirmed.'}
            </p>
          ) : null}
          {result ? (
            <section
              className="cm-notification-saved-send"
              aria-label="Saved send record"
              data-testid="customer-saved-send-card"
            >
              <h3>Saved send record</h3>
              <dl className="cm-notification-saved-send-list">
                <dt>Outcome</dt>
                <dd data-testid="customer-saved-send-outcome">
                  {notificationOutcomeLabel(result.outcome)}
                </dd>
                <dt>Mode</dt>
                <dd>{result.simulated ? 'Simulated (console)' : 'Provider'}</dd>
                <dt>Handset receipt</dt>
                <dd>{result.handsetReceipt === 'DELIVERED' ? 'Confirmed' : 'Not confirmed'}</dd>
                <dt>Saved at</dt>
                <dd>{formatDateTime(result.sentAt ?? result.createdAt)}</dd>
              </dl>
              <p className="cm-notification-simulation-note">
                {result.simulated
                  ? 'Simulated delivery · no handset message was sent.'
                  : 'Provider acceptance is not proof of handset receipt.'}
              </p>
              <button
                type="button"
                className="cm-text-button"
                disabled={loading}
                onClick={() => void loadWorkspace()}
                data-testid="customer-saved-send-reopen"
              >
                Reopen from history
              </button>
              <details>
                <summary>Diagnostics</summary>
                <code>{result.deliveryId}</code>
              </details>
            </section>
          ) : null}
          {actionNotice ? (
            <p className="cm-notification-result" role="status">
              {actionNotice}
            </p>
          ) : null}
          {actionError ? (
            <p className="cm-notification-error" role="alert">
              {actionError}
            </p>
          ) : null}

          {!composing && !preview ? (
            <button
              type="button"
              className="cm-button cm-button-primary cm-notification-start"
              disabled={!workspace.canSend || !workspace.sms.available || busy}
              onClick={() => {
                setActionError(null);
                setActionNotice(null);
                setResult(null);
                setComposing(true);
              }}
            >
              Send notification
            </button>
          ) : null}

          {composing && !preview ? (
            <div className="cm-notification-composer" data-testid="customer-notification-composer">
              <h3>Send to {customerName}</h3>
              <p className="cm-muted">
                SMS · {workspace.sms.destinationMasked ?? 'verified destination unavailable'} · one
                customer only
              </p>
              <label htmlFor={`customer-notification-message-${customer.id}`}>Message</label>
              <textarea
                id={`customer-notification-message-${customer.id}`}
                value={draft}
                maxLength={1000}
                rows={4}
                disabled={busy}
                aria-describedby={`customer-notification-guidance-${customer.id}`}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
              <div className="cm-notification-composer-meta">
                <small id={`customer-notification-guidance-${customer.id}`}>
                  1–1,000 characters. Links, email addresses, and long numeric codes are not
                  allowed.
                </small>
                <small>{draft.length} / 1,000</small>
              </div>
              <div className="cm-actions-row">
                <button
                  type="button"
                  className="cm-button cm-button-secondary"
                  disabled={busy}
                  onClick={() => {
                    setComposing(false);
                    setDraft('');
                    setActionError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="cm-button cm-button-primary"
                  disabled={busy || !draft.trim() || !workspace.sms.available || !workspace.canSend}
                  onClick={() => void createPreview()}
                >
                  {busy ? 'Preparing preview…' : 'Preview message'}
                </button>
              </div>
            </div>
          ) : null}

          {preview ? (
            <div className="cm-notification-preview" data-testid="customer-notification-preview">
              <div>
                <p className="cm-eyebrow">REVIEW BEFORE SENDING</p>
                <h3>Confirm this exact message</h3>
              </div>
              <dl>
                <div>
                  <dt>To</dt>
                  <dd>
                    {customerName} · {preview.destinationMasked}
                  </dd>
                </div>
                <div>
                  <dt>Channel</dt>
                  <dd>SMS text message</dd>
                </div>
              </dl>
              <blockquote>{preview.message}</blockquote>
              <p
                className={
                  preview.simulated
                    ? 'cm-notification-simulation-note'
                    : 'cm-notification-live-note'
                }
              >
                {preview.simulated
                  ? 'SIMULATED DELIVERY — console only. No message will be sent to a handset.'
                  : 'REAL SMS — confirming sends this exact message to the customer’s verified phone.'}
              </p>
              <p className="cm-muted">
                Provider acceptance is not proof of handset receipt. Handset receipt is reported
                separately.
              </p>
              <div className="cm-actions-row">
                <button
                  type="button"
                  className="cm-button cm-button-secondary"
                  disabled={busy}
                  onClick={() => setPreview(null)}
                >
                  Back to edit
                </button>
                <button
                  type="button"
                  className="cm-button cm-button-primary"
                  disabled={busy}
                  onClick={() => void confirmPreview()}
                >
                  {busy ? 'Confirming…' : 'Confirm and send'}
                </button>
              </div>
            </div>
          ) : null}

          <div className="cm-notification-history" data-testid="customer-notification-history">
            <div className="cm-notification-history-heading">
              <div>
                <p className="cm-eyebrow">AUDITABLE ACTIVITY</p>
                <h3>Notification history</h3>
              </div>
              <button
                type="button"
                className="cm-text-button"
                disabled={loading}
                onClick={() => void loadWorkspace()}
              >
                Refresh history
              </button>
            </div>
            {workspace.history.data.length === 0 ? (
              <p className="cm-empty-state">
                No staff notifications have been recorded for this customer.
              </p>
            ) : (
              <div className="cm-notification-history-list">
                {workspace.history.data.map((item) => (
                  <article
                    className="cm-notification-history-row"
                    key={item.deliveryId}
                    data-testid="customer-notification-history-row"
                  >
                    <div className="cm-notification-history-meta">
                      <strong>{formatDateTime(item.sentAt)}</strong>
                      <span>{item.sender}</span>
                      <span>
                        {item.channel} · {notificationOutcomeLabel(item.outcome)}
                      </span>
                      <span>
                        Handset receipt:{' '}
                        {item.handsetReceipt === 'DELIVERED' ? 'confirmed' : 'not confirmed'}
                      </span>
                    </div>
                    {item.simulated ? (
                      <p className="cm-notification-simulation-note">
                        Simulated delivery · no handset message was sent.
                      </p>
                    ) : null}
                    <p className="cm-notification-history-message">{item.message}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
};
