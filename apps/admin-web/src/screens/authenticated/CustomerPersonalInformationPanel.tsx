import React, { type FormEvent, useEffect, useRef, useState } from 'react';

import {
  addressSignature,
  countryCodesMatch,
  getCustomerCalendarDate,
  getIdentityDocumentTypes,
  getPhoneCountry,
  normalizeCustomerText,
  normalizeEmailAddress,
  normalizeIsoCountryCode,
  normalizePhoneNumber,
  validateAddressFields,
  validateContactFields,
  validateIdentityDocumentFields,
  validateProfileFields,
} from '../../../../../src/customer/customer-validation';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import { maskContactValue, maskCustomerReference } from './customer-masking';
import {
  CustomerCountrySelect,
  CustomerFieldError,
  CustomerPhoneField,
} from './CustomerFormFields';
import { countryNameForCode, isNigeriaIdentityType } from './CountrySelect';

interface ProfileRecord {
  id?: string;
  displayName: string;
  legalName: string | null;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  dateOfBirth: string | null;
  nationality: string | null;
}

interface AddressRecord {
  id: string;
  type: 'RESIDENTIAL' | 'BUSINESS' | 'MAILING';
  lineOne: string;
  lineTwo: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string | null;
  isPrimary: boolean;
}

interface ContactRecord {
  id: string;
  type: 'PHONE' | 'EMAIL';
  /** May be omitted by the API, which deliberately returns only maskedValue. */
  value?: string;
  maskedValue?: string;
  isPrimary: boolean;
  verifiedAt: string | null;
}

interface IdentityRecord {
  id: string;
  type: IdentityType;
  maskedDocumentNumber: string;
  issuingCountry: string;
  issuedAt: string | null;
  expiresAt: string | null;
}

type IdentityType =
  | 'BVN'
  | 'NIN'
  | 'INTERNATIONAL_PASSPORT'
  | 'DRIVERS_LICENSE'
  | 'VOTERS_CARD'
  | 'BUSINESS_REGISTRATION';

type AddressType = AddressRecord['type'];
type ContactType = ContactRecord['type'];

function supportsIdentityDates(type: IdentityType): boolean {
  return !isNigeriaIdentityType(type);
}

interface CustomerPersonalInformationPanelProps {
  customerId: string;
  customerType?: string;
  /** Masked reference for the review aside; never a raw identifier when supplied. */
  customerReference?: string;
  onProfileUpdated: (profile: Pick<ProfileRecord, 'displayName' | 'legalName'>) => void;
  onVerificationUpdated?: () => void;
  onGuardChange?: (guarded: boolean, busy: boolean) => void;
}

interface ProfileFormState {
  displayName: string;
  legalName: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  nationality: string;
}

interface AddressFormState {
  type: AddressType;
  lineOne: string;
  lineTwo: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  isPrimary: boolean;
}

interface ContactFormState {
  id?: string;
  type: ContactType;
  value: string;
  phoneCountry: string;
  isPrimary: boolean;
}

interface IdentityFormState {
  id?: string;
  type: IdentityType;
  documentNumber: string;
  issuingCountry: string;
  issuedAt: string;
  expiresAt: string;
}

interface ReadResult<T> {
  value: T | null;
  status?: number;
}

function emptyProfile(): ProfileFormState {
  return {
    displayName: '',
    legalName: '',
    firstName: '',
    middleName: '',
    lastName: '',
    dateOfBirth: '',
    nationality: 'NG',
  };
}

function emptyAddress(): AddressFormState {
  return {
    type: 'RESIDENTIAL',
    lineOne: '',
    lineTwo: '',
    city: '',
    state: '',
    country: 'NG',
    postalCode: '',
    isPrimary: true,
  };
}

function requiresOutcomeReview(error: unknown): boolean {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  return ![400, 401, 403, 404, 413, 422].includes(status ?? 0);
}

function messageFor(error: unknown): string {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  if (status === 401) return 'Your workforce session has expired. Sign in again.';
  if (status === 403) return 'This action is not allowed for your current workforce role.';
  if (status === 400) return 'The API rejected one or more fields. Review the form and retry.';
  if (status === 404) return 'The requested customer data is no longer available.';
  if (status === 409)
    return 'A conflicting record already exists. Refresh the customer data and review it.';
  return 'The request outcome could not be confirmed. Refresh customer data and check before retrying.';
}

async function safeGet<T>(path: string): Promise<ReadResult<T>> {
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

function fieldErrorsFrom(error: unknown, valueField = 'value'): Record<string, string> {
  if (!error || typeof error !== 'object' || !('validationErrors' in error)) return {};
  const source = (error as { validationErrors?: unknown }).validationErrors;
  if (!source || typeof source !== 'object') return {};
  return Object.fromEntries(
    Object.entries(source as Record<string, unknown>).flatMap(([field, value]) => {
      const message = Array.isArray(value) ? value.find((item) => typeof item === 'string') : value;
      const name = field === 'value' ? valueField : field;
      return typeof message === 'string' ? [[name, message]] : [];
    }),
  );
}

function matchesCustomerReceipt(
  value: unknown,
  customerId: string,
  recordId?: string | null,
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record.customerId === customerId &&
    typeof record.id === 'string' &&
    Boolean(record.id.trim()) &&
    (!recordId || record.id === recordId)
  );
}

// C03 read boundary: a section is shown only when every carried field is the
// shape the panel renders. `customerId` may be omitted by the API (masked
// contact reads do this), but a present value must echo the requested
// customer; a malformed section reads as unavailable, never as empty.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function isNonBlankText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
}
function isRecordId(value: unknown): value is string {
  return isNonBlankText(value) && value === value.trim() && !/\s/.test(value);
}
function isOptionalText(value: unknown): boolean {
  return value == null || isNonBlankText(value);
}
function isCountryCode(value: unknown): boolean {
  return typeof value === 'string' && /^[A-Za-z]{2,3}$/.test(value);
}
export function isVerifiedCustomerDate(value: unknown): value is string {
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
function belongsToCustomer(record: Record<string, unknown>, customerId: string): boolean {
  return !('customerId' in record) || record.customerId === customerId;
}
function hasUniqueIds(records: Array<Record<string, unknown>>): boolean {
  return new Set(records.map((record) => record.id)).size === records.length;
}

export function validCustomerProfileRead(value: unknown, customerId: string): boolean {
  if (!isPlainRecord(value) || !belongsToCustomer(value, customerId)) return false;
  return Boolean(
    (value.id == null || isRecordId(value.id)) &&
    isNonBlankText(value.displayName) &&
    isOptionalText(value.legalName) &&
    isOptionalText(value.firstName) &&
    isOptionalText(value.middleName) &&
    isOptionalText(value.lastName) &&
    (value.dateOfBirth == null || isVerifiedCustomerDate(value.dateOfBirth)) &&
    (value.nationality == null || isCountryCode(value.nationality)),
  );
}

export function validCustomerAddressesRead(value: unknown, customerId: string): boolean {
  if (!Array.isArray(value) || !value.every(isPlainRecord)) return false;
  const records = value as Array<Record<string, unknown>>;
  return Boolean(
    hasUniqueIds(records) &&
    records.filter((record) => record.isPrimary === true).length <= 1 &&
    records.every(
      (record) =>
        belongsToCustomer(record, customerId) &&
        isRecordId(record.id) &&
        ['RESIDENTIAL', 'BUSINESS', 'MAILING'].includes(record.type as string) &&
        isNonBlankText(record.lineOne) &&
        isOptionalText(record.lineTwo) &&
        isNonBlankText(record.city) &&
        isNonBlankText(record.state) &&
        isCountryCode(record.country) &&
        isOptionalText(record.postalCode) &&
        typeof record.isPrimary === 'boolean',
    ),
  );
}

export function validCustomerContactsRead(value: unknown, customerId: string): boolean {
  if (!Array.isArray(value) || !value.every(isPlainRecord)) return false;
  const records = value as Array<Record<string, unknown>>;
  const primaryTypes = records.filter((record) => record.isPrimary === true).map((r) => r.type);
  return Boolean(
    hasUniqueIds(records) &&
    new Set(primaryTypes).size === primaryTypes.length &&
    records.every(
      (record) =>
        belongsToCustomer(record, customerId) &&
        isRecordId(record.id) &&
        ['PHONE', 'EMAIL'].includes(record.type as string) &&
        (isNonBlankText(record.value) || isNonBlankText(record.maskedValue)) &&
        (record.value == null || isNonBlankText(record.value)) &&
        (record.maskedValue == null || isNonBlankText(record.maskedValue)) &&
        typeof record.isPrimary === 'boolean' &&
        (record.verifiedAt == null || isVerifiedCustomerDate(record.verifiedAt)),
    ),
  );
}

export function validCustomerIdentityDocumentsRead(value: unknown, customerId: string): boolean {
  if (!Array.isArray(value) || !value.every(isPlainRecord)) return false;
  const records = value as Array<Record<string, unknown>>;
  return Boolean(
    hasUniqueIds(records) &&
    records.every((record) => {
      const issuedAt = record.issuedAt;
      const expiresAt = record.expiresAt;
      return Boolean(
        belongsToCustomer(record, customerId) &&
        isRecordId(record.id) &&
        [
          'BVN',
          'NIN',
          'INTERNATIONAL_PASSPORT',
          'DRIVERS_LICENSE',
          'VOTERS_CARD',
          'BUSINESS_REGISTRATION',
        ].includes(record.type as string) &&
        isNonBlankText(record.maskedDocumentNumber) &&
        isCountryCode(record.issuingCountry) &&
        (issuedAt == null || isVerifiedCustomerDate(issuedAt)) &&
        (expiresAt == null || isVerifiedCustomerDate(expiresAt)) &&
        (issuedAt == null ||
          expiresAt == null ||
          Date.parse(issuedAt as string) <= Date.parse(expiresAt as string)),
      );
    }),
  );
}

// C24/C25/C26/C27/C29 receipt boundary: a save is reported (and the C28
// saved card shown) only when the receipt identifies this customer/record
// and every field it carries agrees with what was submitted. Fields the
// API omits stay omitted (existing minimal receipts still pass); a carried
// field that contradicts the submission is an unconfirmed outcome, never
// a saved section.
function carriedTextMatches(
  record: Record<string, unknown>,
  field: string,
  expected: unknown,
): boolean {
  if (!(field in record)) return true;
  const value = record[field];
  if (expected == null) return value == null;
  return value === expected;
}

export function validCustomerProfileReceipt(
  value: unknown,
  customerId: string,
  profileId: string | null | undefined,
  submitted: Record<string, unknown>,
): boolean {
  if (!matchesCustomerReceipt(value, customerId, profileId)) return false;
  const record = value as Record<string, unknown>;
  if (!validCustomerProfileRead(record, customerId)) return false;
  return (
    ['displayName', 'legalName', 'firstName', 'middleName', 'lastName'].every((field) =>
      field in submitted ? carriedTextMatches(record, field, submitted[field]) : true,
    ) &&
    (!('dateOfBirth' in submitted) ||
      submitted.dateOfBirth == null ||
      (typeof record.dateOfBirth === 'string' &&
        record.dateOfBirth.slice(0, 10) === submitted.dateOfBirth)) &&
    (!('nationality' in submitted) ||
      submitted.nationality == null ||
      (typeof record.nationality === 'string' &&
        countryCodesMatch(record.nationality, String(submitted.nationality))))
  );
}

export function validCustomerAddressReceipt(
  value: unknown,
  customerId: string,
  addressId: string | null | undefined,
  expected: Record<string, unknown>,
): boolean {
  if (!matchesCustomerReceipt(value, customerId, addressId)) return false;
  const record = value as Record<string, unknown>;
  if ('type' in record && !['RESIDENTIAL', 'BUSINESS', 'MAILING'].includes(record.type as string))
    return false;
  if ('isPrimary' in record && typeof record.isPrimary !== 'boolean') return false;
  if (
    'country' in record &&
    (!isCountryCode(record.country) ||
      (typeof expected.country === 'string' &&
        !countryCodesMatch(record.country as string, expected.country)))
  )
    return false;
  return ['type', 'lineOne', 'lineTwo', 'city', 'state', 'postalCode', 'isPrimary'].every(
    (field) => (field in expected ? carriedTextMatches(record, field, expected[field]) : true),
  );
}

export function validCustomerContactReceipt(
  value: unknown,
  customerId: string,
  contactId: string | null | undefined,
  type: ContactType,
  submitted: { isPrimary: boolean; value?: string },
): boolean {
  if (!matchesCustomerReceipt(value, customerId, contactId)) return false;
  const record = value as Record<string, unknown>;
  if (record.type !== type) return false;
  if ('isPrimary' in record && record.isPrimary !== submitted.isPrimary) return false;
  if (
    ('value' in record && record.value != null && !isNonBlankText(record.value)) ||
    ('maskedValue' in record && record.maskedValue != null && !isNonBlankText(record.maskedValue))
  )
    return false;
  if (
    'verifiedAt' in record &&
    record.verifiedAt != null &&
    !isVerifiedCustomerDate(record.verifiedAt)
  )
    return false;
  // A replaced phone value has no verification proof yet; a receipt still
  // carrying the old verifiedAt would present the new number as verified.
  if (type === 'PHONE' && submitted.value && 'verifiedAt' in record && record.verifiedAt != null)
    return false;
  if (submitted.value && typeof record.value === 'string') {
    const normalize = (text: string) =>
      type === 'EMAIL' ? text.trim().toLowerCase() : text.replace(/[^\d+]/g, '');
    if (normalize(record.value) !== normalize(submitted.value)) return false;
  }
  return true;
}

export function validCustomerIdentityReceipt(
  value: unknown,
  customerId: string,
  identityId: string | null | undefined,
  type: IdentityType,
  submitted: Record<string, unknown>,
  expectedCountry?: string,
): boolean {
  if (!matchesCustomerReceipt(value, customerId, identityId)) return false;
  const record = value as Record<string, unknown>;
  if (record.type !== type) return false;
  if ('maskedDocumentNumber' in record && !isNonBlankText(record.maskedDocumentNumber))
    return false;
  if (
    'issuingCountry' in record &&
    (!isCountryCode(record.issuingCountry) ||
      (expectedCountry !== undefined &&
        !countryCodesMatch(record.issuingCountry as string, expectedCountry)))
  )
    return false;
  for (const field of ['issuedAt', 'expiresAt'] as const) {
    if (!(field in record)) continue;
    const carried = record[field];
    if (carried != null && !isVerifiedCustomerDate(carried)) return false;
    if (field in submitted) {
      const expected = submitted[field];
      if (
        expected == null
          ? carried != null
          : typeof carried !== 'string' || carried.slice(0, 10) !== expected
      )
        return false;
    }
  }
  if (
    typeof record.issuedAt === 'string' &&
    typeof record.expiresAt === 'string' &&
    Date.parse(record.issuedAt) > Date.parse(record.expiresAt)
  )
    return false;
  return true;
}

export function validOtpRequestReceipt(value: unknown, phone: string): boolean {
  if (!isPlainRecord(value) || value.status !== 'OTP_REQUEST_ACCEPTED') return false;
  if ('phone' in value && value.phone !== phone) return false;
  if ('expiresAt' in value && value.expiresAt != null && !isVerifiedCustomerDate(value.expiresAt))
    return false;
  return true;
}

export function validOtpVerificationReceipt(value: unknown, phone: string): string | null {
  if (!isPlainRecord(value) || value.status !== 'PHONE_VERIFIED') return null;
  if ('phone' in value && value.phone !== phone) return null;
  const token = value.verificationToken;
  // The proof is submitted verbatim; a padded or whitespace-bearing token
  // is not the proof the server issued.
  if (typeof token !== 'string' || !token || token !== token.trim() || /\s/.test(token))
    return null;
  return token;
}

export function validPhoneVerificationReceipt(
  value: unknown,
  customerId: string,
  contactId: string,
  submitted: { isPrimary: boolean; value: string },
): boolean {
  if (!matchesCustomerReceipt(value, customerId, contactId)) return false;
  const record = value as Record<string, unknown>;
  if (record.type !== 'PHONE') return false;
  if (!isVerifiedCustomerDate(record.verifiedAt)) return false;
  if ('isPrimary' in record && record.isPrimary !== submitted.isPrimary) return false;
  if (
    ('value' in record &&
      record.value != null &&
      (typeof record.value !== 'string' ||
        record.value.replace(/[^\d+]/g, '') !== submitted.value.replace(/[^\d+]/g, ''))) ||
    ('maskedValue' in record && record.maskedValue != null && !isNonBlankText(record.maskedValue))
  )
    return false;
  return true;
}

function profileFormFrom(profile: ProfileRecord | null): ProfileFormState {
  if (!profile) return emptyProfile();
  return {
    displayName: profile.displayName,
    legalName: profile.legalName ?? '',
    firstName: profile.firstName ?? '',
    middleName: profile.middleName ?? '',
    lastName: profile.lastName ?? '',
    dateOfBirth: profile.dateOfBirth?.slice(0, 10) ?? '',
    nationality: profile.nationality ?? 'NG',
  };
}

export const CustomerPersonalInformationPanel: React.FC<CustomerPersonalInformationPanelProps> = (
  props,
) => {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    props.customerId,
    props.customerType,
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
  return <CustomerPersonalInformationWorkspace key={key} {...props} />;
};

const CustomerPersonalInformationWorkspace: React.FC<CustomerPersonalInformationPanelProps> = ({
  customerId,
  customerType = 'INDIVIDUAL',
  customerReference,
  onProfileUpdated,
  onVerificationUpdated,
  onGuardChange,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const hasFunction = (code: string) => scopes.includes(code);
  const canWriteProfile = hasFunction('customer.create') && !principal?.readOnlyPrincipal;
  const canViewProfile = hasFunction('customer.view');
  const canViewAddress = hasFunction('customer.view_address');
  const canWriteAddress = canViewAddress && canWriteProfile;
  const canViewContacts = hasFunction('customer.view_contact_methods');
  const canWriteContacts = canViewContacts && canWriteProfile;
  const canViewIdentity = hasFunction('customer.view_identity_documents');
  const canWriteIdentity =
    canViewIdentity && hasFunction('kyc.review') && !principal?.readOnlyPrincipal;
  const scopesKey = scopes.join('|');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  /** C28 — which section was just saved, for the confirmation card. */
  const [savedSection, setSavedSection] = useState<
    'profile' | 'address' | 'contact' | 'identity' | null
  >(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [reloadVersion, setReloadVersion] = useState(0);

  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [profileStatus, setProfileStatus] = useState<number | undefined>();
  const [profileEditing, setProfileEditing] = useState(false);
  /* C04 standalone review route. The route is the URL hash `#customer-profile-review`; the draft
     stays in this component's state, so leaving the route returns to the same unsaved draft. */
  const C04_REVIEW_HASH = '#customer-profile-review';
  const [profileReviewRoute, setProfileReviewRoute] = useState(false);
  useEffect(() => {
    const sync = () => setProfileReviewRoute(window.location.hash === C04_REVIEW_HASH);
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  /* The review route needs a draft: when the editor is not open (saved, discarded, or a deep link
     without a draft), leave the route instead of showing an empty review. */
  useEffect(() => {
    if (!profileEditing && window.location.hash === C04_REVIEW_HASH) window.location.hash = '';
  }, [profileEditing]);
  const enterProfileReview = () => {
    window.location.hash = C04_REVIEW_HASH;
  };
  const leaveProfileReview = () => {
    if (window.location.hash === C04_REVIEW_HASH) window.location.hash = '';
    setProfileReviewRoute(false);
  };
  const [profileForm, setProfileForm] = useState<ProfileFormState>(emptyProfile);

  const [addresses, setAddresses] = useState<AddressRecord[] | null>(null);
  const [addressStatus, setAddressStatus] = useState<number | undefined>();
  const [addressForm, setAddressForm] = useState<AddressFormState | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);

  const [contacts, setContacts] = useState<ContactRecord[] | null>(null);
  const [contactStatus, setContactStatus] = useState<number | undefined>();
  const [contactForm, setContactForm] = useState<ContactFormState | null>(null);
  const [showContactValues, setShowContactValues] = useState(false);
  const [verifyContactId, setVerifyContactId] = useState<string | null>(null);
  const [verifyPhoneValue, setVerifyPhoneValue] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [uncertain, setUncertain] = useState<
    'profile' | 'address' | 'contact' | 'identity' | 'otp' | null
  >(null);
  const [reviewLoaded, setReviewLoaded] = useState(false);
  const [discardSection, setDiscardSection] = useState<
    'profile' | 'address' | 'contact' | 'identity' | 'otp' | null
  >(null);
  const preserveOnReload = useRef(false);
  const discardDialogRef = useRef<HTMLElement>(null);
  useDialogFocus(discardDialogRef, Boolean(discardSection), () => setDiscardSection(null));

  const [identityDocuments, setIdentityDocuments] = useState<IdentityRecord[] | null>(null);
  const [identityStatus, setIdentityStatus] = useState<number | undefined>();
  const [identityForm, setIdentityForm] = useState<IdentityFormState | null>(null);

  const editorActive = Boolean(
    profileEditing || addressForm || contactForm || identityForm || verifyContactId,
  );
  const draftTarget = profileEditing
    ? 'c360-profile-editor'
    : contactForm
      ? 'c360-contact-editor'
      : addressForm
        ? 'c360-address-editor'
        : identityForm
          ? 'c360-identity-editor'
          : verifyContactId && otpRequested
            ? 'c360-otp-editor'
            : null;
  const guarded = editorActive || Boolean(uncertain) || busy;
  useEffect(() => {
    onGuardChange?.(guarded, busy);
  }, [guarded, busy, onGuardChange]);
  useEffect(() => {
    if (!guarded) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [guarded]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setFieldErrors({});
    if (!preserveOnReload.current) {
      setProfileEditing(false);
      setProfileForm(emptyProfile());
      setAddressForm(null);
      setAddressId(null);
      setContactForm(null);
      setIdentityForm(null);
      setVerifyContactId(null);
      setOtpRequested(false);
      setOtpCode('');
      setVerificationToken('');
      setShowContactValues(false);
    }
    const id = encodeURIComponent(customerId);
    const requests = Promise.all([
      canViewProfile ? safeGet<ProfileRecord>(`/customers/${id}/profile`) : Promise.resolve(null),
      canViewAddress
        ? safeGet<AddressRecord[]>(`/customers/${id}/addresses`)
        : Promise.resolve(null),
      canViewContacts
        ? safeGet<ContactRecord[]>(`/customers/${id}/contact-methods`)
        : Promise.resolve(null),
      canViewIdentity
        ? safeGet<IdentityRecord[]>(`/customers/${id}/identity-documents`)
        : Promise.resolve(null),
    ]);
    requests
      .then(([profileResult, addressResult, contactResult, identityResult]) => {
        if (!active) return;
        setProfile(
          validCustomerProfileRead(profileResult?.value, customerId) ? profileResult!.value : null,
        );
        setProfileStatus(profileResult?.status);
        setAddresses(
          validCustomerAddressesRead(addressResult?.value, customerId)
            ? addressResult!.value
            : null,
        );
        setAddressStatus(addressResult?.status);
        setContacts(
          validCustomerContactsRead(contactResult?.value, customerId) ? contactResult!.value : null,
        );
        setContactStatus(contactResult?.status);
        setIdentityDocuments(
          validCustomerIdentityDocumentsRead(identityResult?.value, customerId)
            ? identityResult!.value
            : null,
        );
        setIdentityStatus(identityResult?.status);
        if (preserveOnReload.current) {
          const echoesCustomer = (value: unknown) =>
            Array.isArray(value)
              ? value.every((item) => isPlainRecord(item) && item.customerId === customerId)
              : isPlainRecord(value) && value.customerId === customerId;
          const validProfile =
            validCustomerProfileRead(profileResult?.value, customerId) &&
            echoesCustomer(profileResult?.value);
          const validAddress =
            validCustomerAddressesRead(addressResult?.value, customerId) &&
            echoesCustomer(addressResult?.value);
          const validContact =
            validCustomerContactsRead(contactResult?.value, customerId) &&
            echoesCustomer(contactResult?.value);
          const validIdentity =
            validCustomerIdentityDocumentsRead(identityResult?.value, customerId) &&
            echoesCustomer(identityResult?.value);
          setReviewLoaded(
            uncertain === 'profile'
              ? validProfile
              : uncertain === 'address'
                ? validAddress
                : uncertain === 'identity'
                  ? validIdentity
                  : validContact,
          );
        }
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError('Authorized personal-information sections could not be loaded.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customerId, scopesKey, reloadVersion]);

  const refresh = (preserve = false) => {
    preserveOnReload.current = preserve;
    setReviewLoaded(false);
    setReloadVersion((value) => value + 1);
  };
  const markUncertain = (kind: 'profile' | 'address' | 'contact' | 'identity' | 'otp') => {
    // C28: an unconfirmed outcome must not sit beside a stale saved card.
    setSavedSection(null);
    setUncertain(kind);
    setReviewLoaded(false);
  };
  const discardEditor = (section: 'profile' | 'address' | 'contact' | 'identity' | 'otp') => {
    if (section === 'profile') setProfileEditing(false);
    if (section === 'address') {
      setAddressForm(null);
      setAddressId(null);
    }
    if (section === 'contact') setContactForm(null);
    if (section === 'identity') setIdentityForm(null);
    if (section === 'otp') {
      setVerifyContactId(null);
      setOtpRequested(false);
      setOtpCode('');
      setVerificationToken('');
    }
    setDiscardSection(null);
    setFieldErrors({});
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      busyRef.current ||
      uncertain ||
      !canWriteProfile ||
      !canViewProfile ||
      (!profile && profileStatus !== 404)
    )
      return;
    const displayNameChanged = !profile || profileForm.displayName !== profile.displayName;
    const legalNameChanged = !profile || profileForm.legalName !== (profile.legalName ?? '');
    const firstNameChanged = !profile || profileForm.firstName !== (profile.firstName ?? '');
    const middleNameChanged = !profile || profileForm.middleName !== (profile.middleName ?? '');
    const lastNameChanged = !profile || profileForm.lastName !== (profile.lastName ?? '');
    const dateOfBirthChanged =
      !profile || profileForm.dateOfBirth !== (profile.dateOfBirth?.slice(0, 10) ?? '');
    const nationalityChanged =
      !profile || !countryCodesMatch(profile.nationality ?? '', profileForm.nationality);
    const validationErrors = validateProfileFields(
      {
        customerType,
        displayName: displayNameChanged ? profileForm.displayName : undefined,
        legalName: legalNameChanged ? profileForm.legalName : undefined,
        firstName:
          customerType === 'INDIVIDUAL' && firstNameChanged ? profileForm.firstName : undefined,
        middleName:
          customerType === 'INDIVIDUAL' && middleNameChanged ? profileForm.middleName : undefined,
        lastName:
          customerType === 'INDIVIDUAL' && lastNameChanged ? profileForm.lastName : undefined,
        dateOfBirth:
          customerType === 'INDIVIDUAL' && dateOfBirthChanged ? profileForm.dateOfBirth : undefined,
        nationality:
          customerType === 'INDIVIDUAL' && nationalityChanged ? profileForm.nationality : undefined,
      },
      {
        requireDisplayName: !profile,
        requireBusinessLegalName: customerType === 'BUSINESS' && !profile,
      },
    );
    if (
      customerType === 'BUSINESS' &&
      profile &&
      legalNameChanged &&
      !normalizeCustomerText(profileForm.legalName)
    ) {
      validationErrors.legalName = 'A business legal name cannot be cleared.';
    }
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      setError('Correct the highlighted profile fields before saving.');
      return;
    }

    const body: Record<string, unknown> = {};
    const displayName = normalizeCustomerText(profileForm.displayName);
    const legalName = normalizeCustomerText(profileForm.legalName);
    if (!profile || profileForm.displayName !== profile.displayName) body.displayName = displayName;
    if (!profile) {
      if (legalName) body.legalName = legalName;
      if (customerType === 'INDIVIDUAL') {
        if (normalizeCustomerText(profileForm.firstName))
          body.firstName = normalizeCustomerText(profileForm.firstName);
        if (normalizeCustomerText(profileForm.middleName))
          body.middleName = normalizeCustomerText(profileForm.middleName);
        if (normalizeCustomerText(profileForm.lastName))
          body.lastName = normalizeCustomerText(profileForm.lastName);
        if (profileForm.dateOfBirth) body.dateOfBirth = profileForm.dateOfBirth;
        const nationality = normalizeIsoCountryCode(profileForm.nationality);
        if (nationality) body.nationality = nationality;
      }
    } else {
      if (profileForm.legalName !== (profile.legalName ?? '')) body.legalName = legalName || null;
      if (customerType === 'INDIVIDUAL') {
        for (const [field, value, previous] of [
          ['firstName', profileForm.firstName, profile.firstName],
          ['middleName', profileForm.middleName, profile.middleName],
          ['lastName', profileForm.lastName, profile.lastName],
        ] as Array<[string, string, string | null]>) {
          const normalized = normalizeCustomerText(value);
          if (value !== (previous ?? '')) body[field] = normalized || null;
        }
        const dateOfBirth = profileForm.dateOfBirth || null;
        if (profileForm.dateOfBirth !== (profile.dateOfBirth?.slice(0, 10) ?? ''))
          body.dateOfBirth = dateOfBirth;
        const oldNationality = normalizeIsoCountryCode(profile.nationality);
        const nextNationality = normalizeIsoCountryCode(profileForm.nationality);
        if (oldNationality !== nextNationality) body.nationality = nextNationality;
      }
    }

    if (Object.keys(body).length === 0) {
      setProfileEditing(false);
      setFieldErrors({});
      setNotice('No profile changes were needed.');
      setError(null);
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setSavedSection(null);
    try {
      const saved = profile
        ? await ApiClient.patch<ProfileRecord>(
            `/customers/${encodeURIComponent(customerId)}/profile`,
            body,
          )
        : await ApiClient.post<ProfileRecord>(
            `/customers/${encodeURIComponent(customerId)}/profile`,
            body,
          );
      if (!mounted.current) return;
      if (!validCustomerProfileReceipt(saved, customerId, profile?.id, body))
        throw new Error('Unconfirmed profile receipt');
      setProfile(saved);
      setProfileForm(profileFormFrom(saved));
      setProfileEditing(false);
      setFieldErrors({});
      onProfileUpdated({ displayName: saved.displayName, legalName: saved.legalName });
      setNotice(
        'Personal information saved. Changes are audited without storing the submitted values in audit metadata.',
      );
      setSavedSection('profile');
      refresh();
    } catch (saveError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(saveError));
      if (requiresOutcomeReview(saveError)) markUncertain('profile');
      setError(messageFor(saveError));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const saveAddress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!addressForm || !addresses || busyRef.current || uncertain || !canWriteAddress) return;
    const normalizedForm = {
      ...addressForm,
      lineOne: normalizeCustomerText(addressForm.lineOne),
      lineTwo: normalizeCustomerText(addressForm.lineTwo) || null,
      city: normalizeCustomerText(addressForm.city),
      state: normalizeCustomerText(addressForm.state),
      country: normalizeIsoCountryCode(addressForm.country) ?? addressForm.country,
      postalCode: normalizeCustomerText(addressForm.postalCode) || null,
    };
    const original = addressId ? addresses?.find((address) => address.id === addressId) : undefined;
    if (addressId && !original) {
      setError('The address could not be reloaded. Refresh the customer data before editing it.');
      return;
    }
    const allValidationErrors = validateAddressFields(normalizedForm);
    const submittedFields = new Set<string>();
    if (original) {
      if (addressForm.type !== original.type) submittedFields.add('type');
      if (addressForm.lineOne !== original.lineOne) submittedFields.add('lineOne');
      if (addressForm.lineTwo !== (original.lineTwo ?? '')) submittedFields.add('lineTwo');
      if (addressForm.city !== original.city) submittedFields.add('city');
      if (addressForm.state !== original.state) submittedFields.add('state');
      if (!countryCodesMatch(addressForm.country, original.country)) {
        submittedFields.add('country');
        submittedFields.add('postalCode');
      }
      if (addressForm.postalCode !== (original.postalCode ?? '')) submittedFields.add('postalCode');
    }
    const validationErrors = original
      ? Object.fromEntries(
          Object.entries(allValidationErrors).filter(([field]) => submittedFields.has(field)),
        )
      : allValidationErrors;
    const identityFieldEdited = [
      'type',
      'lineOne',
      'lineTwo',
      'city',
      'state',
      'country',
      'postalCode',
    ].some((field) => submittedFields.has(field));
    const identityChanged =
      !original ||
      (identityFieldEdited && addressSignature(normalizedForm) !== addressSignature(original));
    if (identityChanged) {
      const duplicate = addresses?.some(
        (address) =>
          address.id !== addressId &&
          addressSignature(address) === addressSignature(normalizedForm),
      );
      if (duplicate)
        validationErrors.lineOne = 'An identical address of this type is already recorded.';
    }
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      setError('Correct the highlighted address fields before saving.');
      return;
    }
    const alpha2Country = normalizeIsoCountryCode(normalizedForm.country);
    if (!alpha2Country) return;

    const body: Record<string, unknown> = {};
    if (!original) {
      Object.assign(body, {
        type: normalizedForm.type,
        lineOne: normalizedForm.lineOne,
        lineTwo: normalizedForm.lineTwo,
        city: normalizedForm.city,
        state: normalizedForm.state,
        country: alpha2Country,
        postalCode: normalizedForm.postalCode,
        isPrimary: normalizedForm.isPrimary,
      });
    } else {
      if (addressForm.type !== original.type) body.type = normalizedForm.type;
      if (addressForm.lineOne !== original.lineOne && normalizedForm.lineOne !== original.lineOne)
        body.lineOne = normalizedForm.lineOne;
      if (
        addressForm.lineTwo !== (original.lineTwo ?? '') &&
        normalizedForm.lineTwo !== original.lineTwo
      )
        body.lineTwo = normalizedForm.lineTwo;
      if (addressForm.city !== original.city && normalizedForm.city !== original.city)
        body.city = normalizedForm.city;
      if (addressForm.state !== original.state && normalizedForm.state !== original.state)
        body.state = normalizedForm.state;
      if (!countryCodesMatch(addressForm.country, original.country)) body.country = alpha2Country;
      if (addressForm.postalCode !== (original.postalCode ?? ''))
        body.postalCode = normalizedForm.postalCode;
      if (normalizedForm.isPrimary !== original.isPrimary)
        body.isPrimary = normalizedForm.isPrimary;
    }
    if (Object.keys(body).length === 0) {
      setAddressForm(null);
      setAddressId(null);
      setFieldErrors({});
      setNotice('No address changes were needed.');
      setError(null);
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setSavedSection(null);
    try {
      const saved = addressId
        ? await ApiClient.patch(
            `/customers/${encodeURIComponent(customerId)}/addresses/${encodeURIComponent(addressId)}`,
            body,
          )
        : await ApiClient.post(`/customers/${encodeURIComponent(customerId)}/address`, body);
      if (!mounted.current) return;
      if (
        !validCustomerAddressReceipt(saved, customerId, addressId, {
          ...(original ?? {}),
          ...body,
        })
      )
        throw new Error('Unconfirmed address receipt');
      setAddressForm(null);
      setAddressId(null);
      setFieldErrors({});
      setNotice(
        'Address correction saved. Primary designation is enforced across this customer’s addresses.',
      );
      setSavedSection('address');
      refresh();
    } catch (saveError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(saveError));
      if (requiresOutcomeReview(saveError)) markUncertain('address');
      setError(messageFor(saveError));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const saveContact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!contactForm || !contacts || busyRef.current || uncertain || !canWriteContacts) return;
    const original = contacts?.find((contact) => contact.id === contactForm.id);
    const hasValueInput = Boolean(normalizeCustomerText(contactForm.value));
    const requiresValue = !contactForm.id;
    const validation =
      hasValueInput || requiresValue
        ? validateContactFields(contactForm.type, contactForm.value, contactForm.phoneCountry)
        : {};
    const validationErrors = validation.value
      ? { [contactForm.type === 'PHONE' ? 'phone' : 'email']: validation.value }
      : {};
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      setError('Correct the highlighted contact field before saving.');
      return;
    }

    const body: Record<string, unknown> = { isPrimary: contactForm.isPrimary };
    if (hasValueInput || !contactForm.id) {
      const normalizedValue =
        contactForm.type === 'PHONE'
          ? (normalizePhoneNumber(contactForm.value, contactForm.phoneCountry).e164 ?? '')
          : normalizeEmailAddress(contactForm.value);
      body.value = normalizedValue;
      if (contactForm.type === 'PHONE') body.phoneCountry = contactForm.phoneCountry;
    }
    const isPrimaryUnchanged = original?.isPrimary === contactForm.isPrimary;
    if (original && !hasValueInput && isPrimaryUnchanged) {
      setContactForm(null);
      setFieldErrors({});
      setNotice('No contact changes were needed.');
      setError(null);
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setSavedSection(null);
    try {
      const saved = contactForm.id
        ? await ApiClient.patch(
            `/customers/${encodeURIComponent(customerId)}/contact-methods/${encodeURIComponent(contactForm.id)}`,
            body,
          )
        : await ApiClient.post(`/customers/${encodeURIComponent(customerId)}/contact-method`, {
            type: contactForm.type,
            ...body,
          });
      if (!mounted.current) return;
      if (
        !validCustomerContactReceipt(saved, customerId, contactForm.id, contactForm.type, {
          isPrimary: contactForm.isPrimary,
          value: typeof body.value === 'string' ? body.value : undefined,
        })
      )
        throw new Error('Unconfirmed contact receipt');
      setContactForm(null);
      setFieldErrors({});
      setNotice(
        'Contact correction saved. Leave an existing value blank to retain it; replacing a phone clears its prior verification proof.',
      );
      setSavedSection('contact');
      refresh();
    } catch (saveError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(saveError, contactForm.type === 'PHONE' ? 'phone' : 'email'));
      if (requiresOutcomeReview(saveError)) markUncertain('contact');
      setError(messageFor(saveError));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const requestOtp = async (contact: ContactRecord) => {
    if (!canWriteContacts || busyRef.current || editorActive || uncertain) return;
    if (contact.type !== 'PHONE') {
      setError('Phone ownership verification applies to phone contacts only.');
      return;
    }
    if (!contact.value) {
      setError(
        'The contact value is masked by the API, so it cannot be submitted to the existing OTP flow.',
      );
      return;
    }
    const normalized = normalizePhoneNumber(contact.value, getPhoneCountry(contact.value));
    if (!normalized.valid || !normalized.e164 || normalized.country !== 'NG') {
      setError('The current OTP flow supports valid Nigerian phone numbers only.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setNotice(null);
    try {
      const receipt = await ApiClient.post<{ status: string }>('/customers/registration/otp', {
        phone: normalized.e164,
      });
      if (!mounted.current) return;
      if (!validOtpRequestReceipt(receipt, normalized.e164))
        throw new Error('Unconfirmed OTP request');
      setSavedSection(null);
      setVerifyContactId(contact.id);
      setVerifyPhoneValue(normalized.e164);
      setOtpRequested(true);
      setOtpCode('');
      setVerificationToken('');
      setNotice(
        'OTP request accepted; delivery is not confirmed. Enter the one-time code if received.',
      );
    } catch (otpError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(otpError));
      if (requiresOutcomeReview(otpError)) markUncertain('otp');
      setError(messageFor(otpError));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const verifyPhone = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWriteContacts || !verifyContactId || busyRef.current || uncertain || !otpRequested)
      return;
    const normalized = normalizePhoneNumber(verifyPhoneValue, 'NG');
    if (!normalized.valid || !normalized.e164 || normalized.country !== 'NG') {
      setError('The existing OTP flow can verify Nigerian phone numbers only.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setNotice(null);
    let verificationSaveStarted = false;
    try {
      let token = verificationToken;
      if (!token) {
        const result = await ApiClient.post<{ status: string; verificationToken: string }>(
          '/customers/registration/otp/verify',
          { phone: normalized.e164, code: otpCode.trim() },
        );
        if (!mounted.current) return;
        const proof = validOtpVerificationReceipt(result, normalized.e164);
        if (!proof) {
          throw new Error('Verification token unavailable');
        }
        token = proof;
        setVerificationToken(token);
      }
      const contact = contacts?.find((item) => item.id === verifyContactId);
      verificationSaveStarted = true;
      const saved = await ApiClient.patch(
        `/customers/${encodeURIComponent(customerId)}/contact-methods/${encodeURIComponent(verifyContactId)}`,
        {
          value: normalized.e164,
          phoneCountry: 'NG',
          isPrimary: Boolean(contact?.isPrimary),
          verificationToken: token,
        },
      );
      if (!mounted.current) return;
      if (
        !validPhoneVerificationReceipt(saved, customerId, verifyContactId, {
          isPrimary: Boolean(contact?.isPrimary),
          value: normalized.e164,
        })
      )
        throw new Error('Unconfirmed phone verification receipt');
      setOtpRequested(false);
      setOtpCode('');
      setVerificationToken('');
      setVerifyContactId(null);
      setNotice('Phone verified. The customer remains in its current lifecycle status.');
      onVerificationUpdated?.();
      refresh();
    } catch (verifyError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(verifyError));
      if (requiresOutcomeReview(verifyError) || verificationSaveStarted) markUncertain('otp');
      setError(
        verificationSaveStarted
          ? 'Phone verification outcome could not be confirmed. Refresh and review the contact before another action.'
          : messageFor(verifyError),
      );
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const saveIdentity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!identityForm || !identityDocuments || busyRef.current || uncertain || !canWriteIdentity)
      return;
    const original = identityDocuments?.find((document) => document.id === identityForm.id);
    const typeChanged = Boolean(original) && identityForm.type !== original?.type;
    const countryChanged =
      Boolean(original) &&
      !countryCodesMatch(identityForm.issuingCountry, original?.issuingCountry);
    const numberProvided = Boolean(normalizeCustomerText(identityForm.documentNumber));
    const datesSupported = supportsIdentityDates(identityForm.type);
    const validationErrors = validateIdentityDocumentFields(
      {
        type: identityForm.type,
        documentNumber: numberProvided
          ? normalizeCustomerText(identityForm.documentNumber)
          : undefined,
        issuingCountry: identityForm.issuingCountry,
        issuedAt: datesSupported ? identityForm.issuedAt || undefined : undefined,
        expiresAt: datesSupported ? identityForm.expiresAt || undefined : undefined,
      },
      {
        requireDocumentNumber: !identityForm.id || typeChanged,
        requireIssuingCountry: !identityForm.id || typeChanged || countryChanged || numberProvided,
      },
    );
    if (
      typeChanged &&
      isNigeriaIdentityType(identityForm.type) &&
      (original?.issuedAt || original?.expiresAt)
    ) {
      validationErrors.type =
        'Remove existing issue and expiry dates in a separate correction before switching to BVN or NIN.';
    }
    if (!getIdentityDocumentTypes(customerType).some((type) => type === identityForm.type)) {
      validationErrors.type = 'Choose a document type supported for this customer type.';
    }
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      setError('Correct the highlighted identity-document fields before saving.');
      return;
    }

    const body: Record<string, unknown> = {};
    if (!identityForm.id) {
      Object.assign(body, {
        type: identityForm.type,
        documentNumber: normalizeCustomerText(identityForm.documentNumber),
        issuingCountry: normalizeIsoCountryCode(identityForm.issuingCountry),
      });
      if (datesSupported) {
        body.issuedAt = identityForm.issuedAt || null;
        body.expiresAt = identityForm.expiresAt || null;
      }
    } else {
      if (typeChanged) body.type = identityForm.type;
      if (numberProvided) body.documentNumber = normalizeCustomerText(identityForm.documentNumber);
      if (countryChanged)
        body.issuingCountry = normalizeIsoCountryCode(identityForm.issuingCountry);
      if (datesSupported && identityForm.issuedAt !== (original?.issuedAt?.slice(0, 10) ?? '')) {
        body.issuedAt = identityForm.issuedAt || null;
      }
      if (datesSupported && identityForm.expiresAt !== (original?.expiresAt?.slice(0, 10) ?? '')) {
        body.expiresAt = identityForm.expiresAt || null;
      }
    }
    if (Object.keys(body).length === 0) {
      setIdentityForm(null);
      setFieldErrors({});
      setNotice('No identity-document changes were needed.');
      setError(null);
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setSavedSection(null);
    try {
      const saved = identityForm.id
        ? await ApiClient.patch(
            `/customers/${encodeURIComponent(customerId)}/identity-documents/${encodeURIComponent(identityForm.id)}`,
            body,
          )
        : await ApiClient.post(
            `/customers/${encodeURIComponent(customerId)}/identity-document`,
            body,
          );
      if (!mounted.current) return;
      if (
        !validCustomerIdentityReceipt(
          saved,
          customerId,
          identityForm.id,
          identityForm.type,
          body,
          typeof body.issuingCountry === 'string' ? body.issuingCountry : original?.issuingCountry,
        )
      )
        throw new Error('Unconfirmed identity receipt');
      setIdentityForm(null);
      setFieldErrors({});
      setNotice(
        'Identity metadata saved. The document number remains masked and is not included in audit metadata.',
      );
      setSavedSection('identity');
      refresh();
    } catch (saveError) {
      if (!mounted.current) return;
      setFieldErrors(fieldErrorsFrom(saveError, 'documentNumber'));
      if (requiresOutcomeReview(saveError)) markUncertain('identity');
      setError(messageFor(saveError));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const startAddressEdit = (address?: AddressRecord) => {
    if (editorActive || uncertain || busyRef.current || !addresses) return;
    setSavedSection(null);
    setFieldErrors({});
    setAddressId(address?.id ?? null);
    setAddressForm(
      address
        ? {
            type: address.type,
            lineOne: address.lineOne,
            lineTwo: address.lineTwo ?? '',
            city: address.city,
            state: address.state,
            country: address.country,
            postalCode: address.postalCode ?? '',
            isPrimary: address.isPrimary,
          }
        : emptyAddress(),
    );
  };

  const startContactEdit = (contact?: ContactRecord) => {
    if (editorActive || uncertain || busyRef.current || !contacts) return;
    setSavedSection(null);
    setFieldErrors({});
    setContactForm(
      contact
        ? {
            id: contact.id,
            type: contact.type,
            value: '',
            phoneCountry:
              contact.type === 'PHONE' && contact.value ? getPhoneCountry(contact.value) : 'NG',
            isPrimary: contact.isPrimary,
          }
        : { type: 'PHONE', value: '', phoneCountry: 'NG', isPrimary: true },
    );
  };

  const startIdentityEdit = (document?: IdentityRecord) => {
    if (editorActive || uncertain || busyRef.current || !identityDocuments) return;
    setSavedSection(null);
    setFieldErrors({});
    setIdentityForm(
      document
        ? {
            id: document.id,
            type: document.type,
            documentNumber: '',
            issuingCountry: isNigeriaIdentityType(document.type)
              ? 'NG'
              : (normalizeIsoCountryCode(document.issuingCountry) ?? document.issuingCountry),
            issuedAt: document.issuedAt?.slice(0, 10) ?? '',
            expiresAt: document.expiresAt?.slice(0, 10) ?? '',
          }
        : {
            id: undefined,
            type: customerType === 'BUSINESS' ? 'BUSINESS_REGISTRATION' : 'NIN',
            documentNumber: '',
            issuingCountry: 'NG',
            issuedAt: '',
            expiresAt: '',
          },
    );
  };

  if (loading)
    return (
      <div className="cm-panel cm-loading-panel">
        Loading authorized personal-information sections…
      </div>
    );

  const profileChanges: Array<[string, string, string | null]> = (
    [
      ['Display name', profile?.displayName ?? '', profileForm.displayName],
      ['Legal name', profile?.legalName ?? '', profileForm.legalName],
      [
        'First name',
        profile?.firstName ?? '',
        customerType === 'INDIVIDUAL' ? profileForm.firstName : null,
      ],
      [
        'Middle name',
        profile?.middleName ?? '',
        customerType === 'INDIVIDUAL' ? profileForm.middleName : null,
      ],
      [
        'Last name',
        profile?.lastName ?? '',
        customerType === 'INDIVIDUAL' ? profileForm.lastName : null,
      ],
      [
        'Date of birth',
        profile?.dateOfBirth?.slice(0, 10) ?? '',
        customerType === 'INDIVIDUAL' ? profileForm.dateOfBirth : null,
      ],
      [
        'Nationality',
        profile?.nationality ?? '',
        customerType === 'INDIVIDUAL' ? profileForm.nationality : null,
      ],
    ] as Array<[string, string, string | null]>
  ).filter(([, saved, proposed]) => proposed !== null && proposed !== saved);

  return (
    <div className="cm-personal-grid cm-personal-grid--c03">
      <nav className="cm-section-nav cm-card-wide" aria-label="Personal information sections">
        <a href="#c360-profile">Profile</a>
        <a href="#c360-contacts">Contacts</a>
        <a href="#c360-addresses">Addresses</a>
        <a href="#c360-identity">Identity metadata</a>
        <a href="#c360-preferences">Preferences</a>
      </nav>
      {savedSection && (
        <section
          className="cm-card cm-card-wide cm-saved-layout"
          style={{ gridColumn: '1 / -1' }}
          aria-label="Customer information saved"
        >
          <div className="cm-saved-main">
            <div className="cm-card-heading">
              <div>
                <p className="cm-eyebrow">CUSTOMER INFORMATION SAVED</p>
                <h2>Saved information</h2>
              </div>
            </div>
            <dl className="cm-detail-grid">
              <div>
                <dt>Customer</dt>
                <dd>
                  {[
                    profile?.displayName || profile?.legalName,
                    maskCustomerReference(customerReference ?? customerId),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </div>
              <div>
                <dt>Changed section</dt>
                <dd>{savedSection}</dd>
              </div>
              <div>
                <dt>Verification status</dt>
                <dd>Only the result actually returned</dd>
              </div>
            </dl>
            <p className="cm-policy-note cm-policy-note--saved" role="note">
              <strong>Reopen the saved section.</strong> No KYC, lifecycle, tier or financial
              eligibility is inferred from saving this section.
            </p>
            <div className="cm-actions-row">
              <button
                className="cm-button cm-button-secondary"
                type="button"
                onClick={() => {
                  const target =
                    savedSection === 'address'
                      ? 'c360-addresses'
                      : savedSection === 'contact'
                        ? 'c360-contacts'
                        : savedSection === 'identity'
                          ? 'c360-identity'
                          : 'c360-profile';
                  document.getElementById(target)?.scrollIntoView?.({ block: 'start' });
                }}
              >
                Reopen{' '}
                {savedSection === 'address'
                  ? 'addresses'
                  : savedSection === 'contact'
                    ? 'contacts'
                    : savedSection === 'identity'
                      ? 'identity metadata'
                      : 'profile'}
              </button>
              <button
                className="cm-button cm-button-secondary"
                type="button"
                onClick={() => setSavedSection(null)}
              >
                Dismiss saved confirmation
              </button>
            </div>
          </div>
          <aside className="cm-card cm-saved-aside" aria-label="Partial and uncertain writes">
            <p className="cm-eyebrow">PARTIAL AND UNCERTAIN WRITES</p>
            <h3>Partial and uncertain writes</h3>
            <p>
              If a multi-call operation saves one record before another fails, report which part
              persisted. Keep unconfirmed context and reconcile before another submission.
            </p>
          </aside>
        </section>
      )}
      {/* C03 — two-column composition: profile + contact on the left, address + identity on the right. */}
      <div className="cm-personal-column cm-personal-column--primary">
        {error && (
          <div className="cm-error cm-card-wide" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="cm-notice cm-card-wide" role="status">
            {notice}
          </div>
        )}

        {editorActive && !uncertain && (
          <div className="cm-personal-draft-banner cm-card-wide" role="status">
            <div>
              <strong>Draft in progress</strong>
              <p>
                Finish or discard the current draft before starting another action. Leaving the
                customer workspace or changing session discards local drafts and one-time proofs.
              </p>
            </div>
            {draftTarget && <a href={`#${draftTarget}`}>Return to draft</a>}
          </div>
        )}
        {uncertain && (
          <section
            className="cm-card cm-card-wide cm-policy-notice cm-policy-notice-warning"
            aria-labelledby="c360-review-title"
          >
            <h2 id="c360-review-title">Review an unconfirmed or conflicting action</h2>
            <p>
              The {uncertain} action may already have taken effect. Further writes are blocked.
              Refresh and inspect the current records before deciding what to do. A refreshed list
              cannot prove whether an OTP was delivered or an earlier operation occurred.
            </p>
            <p>
              The draft is retained here for comparison only; unlocking discards it and does not
              retry the action. Drafts and this lock are lost when leaving the customer workspace,
              changing session, or reloading the browser.
            </p>
            <button
              type="button"
              className="cm-button cm-button-secondary"
              disabled={busy || loading}
              onClick={() => refresh(true)}
            >
              Refresh personal records for review
            </button>
            {reviewLoaded && (
              <div>
                <p>
                  Current {uncertain === 'otp' ? 'contact' : uncertain} records loaded. Inspect the
                  relevant section and any available audit history. Masked values may not establish
                  an exact match.
                </p>
                {uncertain === 'profile' && profile && (
                  <p>
                    Current profile: {profile.displayName} ·{' '}
                    {profile.legalName || 'No legal name recorded'} ·{' '}
                    {profile.firstName || 'No first name'} ·{' '}
                    {profile.middleName || 'No middle name'} · {profile.lastName || 'No last name'}{' '}
                    · {profile.dateOfBirth || 'No birth date'} ·{' '}
                    {profile.nationality || 'No nationality'}
                  </p>
                )}
                <button
                  type="button"
                  className="cm-button cm-button-secondary"
                  onClick={() => {
                    if (uncertain === 'otp') discardEditor('otp');
                    else discardEditor(uncertain);
                    setUncertain(null);
                    setReviewLoaded(false);
                    setError(null);
                    setNotice(
                      'Review acknowledged. The earlier action may still have occurred; start a new action only after checking the current record and audit history.',
                    );
                  }}
                >
                  I reviewed the records; discard draft and unlock
                </button>
              </div>
            )}
            {!reviewLoaded && (
              <p>Review remains locked until the relevant records load successfully.</p>
            )}
          </section>
        )}
        {discardSection && (
          <div className="cm-modal-backdrop" role="presentation">
            <section
              ref={discardDialogRef}
              tabIndex={-1}
              className="cm-confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="c360-discard-title"
            >
              <h2 id="c360-discard-title">Discard {discardSection} draft?</h2>
              <p>
                Unsaved changes and any one-time proof in this workspace will be lost.
                {uncertain
                  ? ' The earlier action may already have occurred; discarding does not unlock further writes.'
                  : ''}
              </p>
              <button
                type="button"
                className="cm-button cm-button-secondary"
                onClick={() => setDiscardSection(null)}
              >
                Keep editing
              </button>{' '}
              <button
                type="button"
                className="cm-button cm-button-danger"
                onClick={() => discardEditor(discardSection)}
              >
                Discard draft
              </button>
            </section>
          </div>
        )}
        <article id="c360-profile" className="cm-card cm-card-wide">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">PROFILE</p>
              <h2>Personal information</h2>
            </div>
            {canViewProfile && canWriteProfile && !profileEditing && (
              <button
                className="cm-button cm-button-secondary"
                type="button"
                disabled={
                  editorActive || Boolean(uncertain) || busy || (!profile && profileStatus !== 404)
                }
                onClick={() => {
                  if (
                    editorActive ||
                    uncertain ||
                    busyRef.current ||
                    (!profile && profileStatus !== 404)
                  )
                    return;
                  setProfileForm(profileFormFrom(profile));
                  setFieldErrors({});
                  setSavedSection(null);
                  setProfileEditing(true);
                }}
              >
                Review profile change
              </button>
            )}
          </div>
          {!canViewProfile ? (
            <p className="cm-muted">
              Profile fields are restricted to authorized customer viewers.
            </p>
          ) : profileEditing && profileReviewRoute ? (
            <form
              id="c360-profile-review"
              className="cm-editor-form cm-personal-review"
              noValidate
              onSubmit={saveProfile}
              aria-labelledby="c360-profile-review-title"
            >
              <div className="cm-personal-editor__heading">
                <p className="cm-eyebrow">CUSTOMER PROFILE REVIEW</p>
                <h2 id="c360-profile-review-title">Review customer profile changes</h2>
                <p>
                  Nothing is saved until you choose Save profile. Your draft is kept if you go back.
                </p>
              </div>
              <section className="cm-before-after" aria-label="Proposed profile changes">
                <p className="cm-eyebrow">BEFORE AND AFTER</p>
                {profileChanges.length === 0 ? (
                  <p className="cm-muted">No changes to save. Go back and edit the draft.</p>
                ) : (
                  <table className="cm-table">
                    <caption className="cm-sr-only">
                      Changed fields: saved and proposed values
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Saved</th>
                        <th scope="col">Proposed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profileChanges.map(([label, saved, proposed]) => (
                        <tr key={label}>
                          <td>{label}</td>
                          <td>{saved || 'Not recorded'}</td>
                          <td>{proposed || 'Cleared'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <aside className="cm-card cm-effect-aside" aria-label="Effect of this profile save">
                <p className="cm-policy-note" role="note">
                  <strong>Profile update only.</strong> This does not change KYC, account lifecycle,
                  class or institution eligibility. The saved record is re-read after the save.
                </p>
              </aside>
              <p
                className="cm-muted"
                data-testid="c04-reason-unavailable"
                aria-label="Reason for this change"
              >
                Reason for this change is unavailable: the profile update contract does not record a
                reason, so none is saved with this change.
              </p>
              <div className="cm-actions-row">
                <button
                  className="cm-button cm-button-primary"
                  type="submit"
                  disabled={
                    busy || Boolean(uncertain) || !canWriteProfile || profileChanges.length === 0
                  }
                >
                  {busy ? 'Saving…' : 'Save profile'}
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={leaveProfileReview}
                  disabled={busy}
                >
                  Back to draft
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={() => setDiscardSection('profile')}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : profileEditing ? (
            <form
              id="c360-profile-editor"
              className="cm-editor-form cm-personal-editor"
              noValidate
              onSubmit={saveProfile}
            >
              <div className="cm-personal-editor__heading">
                <p className="cm-eyebrow">PROFILE DRAFT</p>
                <h3>Update personal information</h3>
                <p>Changes remain local until saved.</p>
              </div>
              <div className="cm-wizard-field-grid">
                <label htmlFor="c360-display-name">
                  Display name <span className="cm-required-indicator">Required</span>
                  <input
                    id="c360-display-name"
                    value={profileForm.displayName}
                    onChange={(event) =>
                      setProfileForm({ ...profileForm, displayName: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.displayName)}
                    aria-describedby={
                      fieldErrors.displayName ? 'c360-display-name-error' : undefined
                    }
                  />
                  <CustomerFieldError
                    id="c360-display-name-error"
                    message={fieldErrors.displayName}
                  />
                </label>
                <label htmlFor="c360-legal-name">
                  Legal name{' '}
                  {customerType === 'BUSINESS' && !profile ? (
                    <span className="cm-required-indicator">
                      Required for a new business profile
                    </span>
                  ) : (
                    <span className="cm-optional-indicator">Optional</span>
                  )}
                  <input
                    id="c360-legal-name"
                    value={profileForm.legalName}
                    onChange={(event) =>
                      setProfileForm({ ...profileForm, legalName: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.legalName)}
                    aria-describedby={fieldErrors.legalName ? 'c360-legal-name-error' : undefined}
                  />
                  <CustomerFieldError id="c360-legal-name-error" message={fieldErrors.legalName} />
                </label>
                {customerType === 'INDIVIDUAL' && (
                  <>
                    <label htmlFor="c360-first-name">
                      First name <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-first-name"
                        value={profileForm.firstName}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, firstName: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.firstName)}
                        aria-describedby={
                          fieldErrors.firstName ? 'c360-first-name-error' : undefined
                        }
                      />
                      <CustomerFieldError
                        id="c360-first-name-error"
                        message={fieldErrors.firstName}
                      />
                    </label>
                    <label htmlFor="c360-middle-name">
                      Middle name <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-middle-name"
                        value={profileForm.middleName}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, middleName: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.middleName)}
                        aria-describedby={
                          fieldErrors.middleName ? 'c360-middle-name-error' : undefined
                        }
                      />
                      <CustomerFieldError
                        id="c360-middle-name-error"
                        message={fieldErrors.middleName}
                      />
                    </label>
                    <label htmlFor="c360-last-name">
                      Last name <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-last-name"
                        value={profileForm.lastName}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, lastName: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.lastName)}
                        aria-describedby={fieldErrors.lastName ? 'c360-last-name-error' : undefined}
                      />
                      <CustomerFieldError
                        id="c360-last-name-error"
                        message={fieldErrors.lastName}
                      />
                    </label>
                    <label htmlFor="c360-date-of-birth">
                      Date of birth <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-date-of-birth"
                        type="date"
                        max={getCustomerCalendarDate()}
                        value={profileForm.dateOfBirth}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, dateOfBirth: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.dateOfBirth)}
                        aria-describedby={
                          fieldErrors.dateOfBirth ? 'c360-date-of-birth-error' : undefined
                        }
                      />
                      <CustomerFieldError
                        id="c360-date-of-birth-error"
                        message={fieldErrors.dateOfBirth}
                      />
                    </label>
                    <CustomerCountrySelect
                      id="c360-nationality"
                      label="Nationality"
                      value={profileForm.nationality}
                      onChange={(value) => setProfileForm({ ...profileForm, nationality: value })}
                      allowEmpty
                      error={fieldErrors.nationality}
                    />
                  </>
                )}
              </div>
              {customerType === 'BUSINESS' && (
                <p className="cm-form-help">
                  Individual name, date-of-birth, and nationality fields are not edited on a
                  business profile. Existing legacy values are left unchanged.
                </p>
              )}
              {!canWriteProfile && (
                <p className="cm-muted">
                  This role may view but cannot correct profile information.
                </p>
              )}
              {/* C04 — confirm exactly what will be saved: saved vs proposed per field, plus the
                frame's effect statement. Derived from the form and the loaded profile, never
                from a guess about server-side consequences. The frame's right-hand card states
                the effect and the re-read requirement before saving. */}
              <div className="cm-review-layout">
                <section className="cm-before-after" aria-label="Before and after">
                  <p className="cm-eyebrow">BEFORE AND AFTER</p>
                  {profileChanges.length === 0 ? (
                    <p className="cm-muted">No changes to save yet.</p>
                  ) : (
                    <table className="cm-table">
                      <thead>
                        <tr>
                          <th>Field</th>
                          <th>Saved</th>
                          <th>Proposed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profileChanges.map(([label, saved, proposed]) => (
                          <tr key={label}>
                            <td>{label}</td>
                            <td>{saved || 'Not recorded'}</td>
                            <td>{proposed || 'Cleared'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
                <aside className="cm-card cm-effect-aside" aria-label="Effect of this action">
                  <p className="cm-eyebrow">EFFECT OF THIS ACTION</p>
                  <h3>Effect of this action</h3>
                  <p className="cm-policy-note" role="note">
                    <strong>Profile update only.</strong> This does not change KYC, account
                    lifecycle, class or institution eligibility.
                  </p>
                  <dl className="cm-detail-grid">
                    <div>
                      <dt>Selected customer</dt>
                      <dd>
                        {customerReference
                          ? maskCustomerReference(customerReference)
                          : profile?.displayName || profile?.legalName || 'Current customer'}
                      </dd>
                    </div>
                    <div>
                      <dt>Current version</dt>
                      <dd>Re-read before save</dd>
                    </div>
                  </dl>
                </aside>
              </div>
              <p className="cm-policy-note" role="note" aria-label="Unsaved local draft">
                <strong>Unsaved local draft.</strong> Changing a field does not save automatically.
                Leaving prompts before discarding current edits.
              </p>
              <dl className="cm-detail-grid" aria-label="Current saved name">
                <div>
                  <dt>Before</dt>
                  <dd>{profile?.displayName || profile?.legalName || 'Not recorded'}</dd>
                </div>
                <div>
                  <dt>Proposed</dt>
                  <dd>
                    {[profileForm.firstName, profileForm.middleName, profileForm.lastName]
                      .map((part) => part.trim())
                      .filter(Boolean)
                      .join(' ') ||
                      profileForm.displayName ||
                      'Not recorded'}
                  </dd>
                </div>
              </dl>
              <div className="cm-actions-row">
                <button
                  className="cm-button cm-button-primary"
                  type="submit"
                  disabled={busy || Boolean(uncertain) || !canWriteProfile}
                >
                  {busy ? 'Saving…' : 'Save profile'}
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={enterProfileReview}
                  disabled={busy || profileChanges.length === 0}
                >
                  Review changes
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={() => setDiscardSection('profile')}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : profile ? (
            <dl className="cm-detail-grid">
              <div>
                <dt>Display name</dt>
                <dd>{profile.displayName || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>Legal name</dt>
                <dd>{profile.legalName || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>First name</dt>
                <dd>{profile.firstName || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>Middle name</dt>
                <dd>{profile.middleName || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>Last name</dt>
                <dd>{profile.lastName || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>Date of birth</dt>
                <dd>{profile.dateOfBirth || 'Not recorded'}</dd>
              </div>
              <div>
                <dt>Nationality</dt>
                <dd>{countryNameForCode(profile.nationality)}</dd>
              </div>
            </dl>
          ) : profileStatus === 404 ? (
            <p className="cm-empty-state">No profile is recorded yet.</p>
          ) : (
            <p className="cm-muted">Profile information could not be loaded.</p>
          )}
          {!canWriteProfile && canViewProfile && (
            <p className="cm-muted">
              Profile corrections require <code>customer.create</code>.
            </p>
          )}
        </article>

        <article id="c360-contacts" className="cm-card">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">CONTACT METHODS</p>
              <h2>Phones and email</h2>
            </div>
            <div className="cm-editor-actions">
              {canViewContacts && contacts?.some((contact) => Boolean(contact.value)) ? (
                <button
                  className="cm-text-button"
                  type="button"
                  aria-pressed={showContactValues}
                  onClick={() => setShowContactValues((value) => !value)}
                >
                  {showContactValues ? 'Mask values' : 'Show values'}
                </button>
              ) : null}
            </div>
          </div>
          {!canViewContacts ? (
            <p className="cm-muted">
              Contact details are restricted to authorized contact-method viewers.
            </p>
          ) : contacts?.length ? (
            <ul className="cm-record-list">
              {contacts.map((contact) => (
                <li className="cm-managed-record" key={contact.id}>
                  <div>
                    <strong>{contact.type}</strong>
                    <span className="cm-secondary-line">
                      {contact.isPrimary ? 'Primary' : 'Additional'} ·{' '}
                      {contact.verifiedAt ? 'Verified' : 'Not verified'}
                    </span>
                    <span className="cm-managed-value">
                      {showContactValues && contact.value
                        ? contact.value
                        : (contact.maskedValue ?? maskContactValue(contact.value ?? ''))}
                    </span>
                  </div>
                  <div className="cm-record-actions">
                    {canWriteContacts && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => startContactEdit(contact)}
                        disabled={editorActive || Boolean(uncertain) || busy || !contacts}
                      >
                        Edit
                      </button>
                    )}
                    {canWriteContacts &&
                      contact.type === 'PHONE' &&
                      !contact.verifiedAt &&
                      verifyContactId !== contact.id &&
                      (!contact.value ? (
                        <span className="cm-secondary-line">
                          Phone value is masked; OTP cannot be requested from this view.
                        </span>
                      ) : getPhoneCountry(contact.value) === 'NG' ? (
                        <button
                          className="cm-text-button"
                          type="button"
                          onClick={() => void requestOtp(contact)}
                          disabled={busy || editorActive || Boolean(uncertain)}
                        >
                          Verify phone
                        </button>
                      ) : (
                        <span className="cm-secondary-line">Current OTP flow is Nigeria-only</span>
                      ))}
                  </div>
                  {canWriteContacts && verifyContactId === contact.id && otpRequested && (
                    <form
                      id="c360-otp-editor"
                      className="cm-otp-form cm-contact-otp"
                      noValidate
                      onSubmit={verifyPhone}
                    >
                      {/* C27 — the challenge flow never fabricates proof; the final state is the
                        server's verification result, not a UI inference. */}
                      <p className="cm-policy-note" role="note">
                        <strong>No fabricated proof.</strong> An expired or incorrect challenge
                        retains the contact as unverified. Resend follows server policy, not an
                        invented timer; the code is never logged, exported or prefilled.
                      </p>
                      <label htmlFor="c360-otp-code">
                        One-time code
                        <input
                          id="c360-otp-code"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={8}
                          value={otpCode}
                          onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ''))}
                          aria-invalid={Boolean(fieldErrors.code)}
                          aria-describedby={fieldErrors.code ? 'c360-otp-code-error' : undefined}
                        />
                        <CustomerFieldError id="c360-otp-code-error" message={fieldErrors.code} />
                      </label>
                      <button
                        className="cm-button cm-button-primary"
                        type="submit"
                        disabled={busy || Boolean(uncertain) || otpCode.length < 4}
                      >
                        {busy
                          ? 'Verifying…'
                          : verificationToken
                            ? 'Retry verification save'
                            : 'Verify phone'}
                      </button>
                      <button
                        type="button"
                        className="cm-button cm-button-secondary"
                        disabled={busy}
                        onClick={() => setDiscardSection('otp')}
                      >
                        Cancel verification
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : contactStatus === 404 || contacts?.length === 0 ? (
            <p className="cm-empty-state">No phone number or email is recorded.</p>
          ) : (
            <p className="cm-muted">Contact information could not be loaded.</p>
          )}
          {/* C03 — recording a contact is not proof of ownership or verification. */}
          <p className="cm-policy-note" role="note" aria-label="Contact ownership is separate">
            <strong>Contact ownership is separate.</strong> Recording a contact does not prove
            ownership or complete phone verification.
          </p>
          {canViewContacts && !canWriteContacts && (
            <p className="cm-muted">
              Contact corrections require <code>customer.create</code>.
            </p>
          )}
          {contactForm && canWriteContacts && (
            <form
              id="c360-contact-editor"
              className="cm-editor-form cm-personal-editor"
              noValidate
              onSubmit={saveContact}
            >
              <h3>{contactForm.id ? 'Edit contact method' : 'Add contact method'}</h3>
              <div className="cm-wizard-field-grid">
                <label htmlFor="c360-contact-type">
                  Type
                  <select
                    id="c360-contact-type"
                    value={contactForm.type}
                    onChange={(event) =>
                      setContactForm({ ...contactForm, type: event.target.value as ContactType })
                    }
                    disabled={Boolean(contactForm.id)}
                    aria-invalid={Boolean(fieldErrors.type)}
                    aria-describedby={fieldErrors.type ? 'c360-contact-type-error' : undefined}
                  >
                    <option value="PHONE">Phone</option>
                    <option value="EMAIL">Email</option>
                  </select>
                  <CustomerFieldError id="c360-contact-type-error" message={fieldErrors.type} />
                </label>
                {contactForm.type === 'PHONE' ? (
                  <CustomerPhoneField
                    id="c360-contact-phone"
                    label="Phone number"
                    value={contactForm.value}
                    country={contactForm.phoneCountry}
                    onChange={(value) => setContactForm({ ...contactForm, value })}
                    onCountryChange={(value) =>
                      setContactForm({ ...contactForm, phoneCountry: value })
                    }
                    error={fieldErrors.phone ?? fieldErrors.value}
                    required
                    helpText={
                      contactForm.id
                        ? 'The API masks saved values. Leave this blank to retain the current number; enter a replacement only when changing it. A replacement clears old verification proof. The existing OTP flow is Nigerian-phone only.'
                        : 'The existing OTP flow is Nigerian-phone only; an international phone can be recorded but not verified through this flow.'
                    }
                  />
                ) : (
                  <label htmlFor="c360-contact-email">
                    Email address{' '}
                    {contactForm.id && (
                      <span className="cm-optional-indicator">Leave blank to retain current</span>
                    )}
                    <input
                      id="c360-contact-email"
                      type="email"
                      autoComplete="email"
                      value={contactForm.value}
                      onChange={(event) =>
                        setContactForm({ ...contactForm, value: event.target.value })
                      }
                      aria-invalid={Boolean(fieldErrors.email ?? fieldErrors.value)}
                      aria-describedby={
                        fieldErrors.email || fieldErrors.value
                          ? 'c360-contact-email-error'
                          : undefined
                      }
                    />
                    <CustomerFieldError
                      id="c360-contact-email-error"
                      message={fieldErrors.email ?? fieldErrors.value}
                    />
                  </label>
                )}
                <label className="cm-checkbox-label">
                  <input
                    type="checkbox"
                    checked={contactForm.isPrimary}
                    onChange={(event) =>
                      setContactForm({ ...contactForm, isPrimary: event.target.checked })
                    }
                  />{' '}
                  Mark as primary
                </label>
              </div>
              {/* C24 — storing a contact method is not claiming ownership verification. */}
              <p className="cm-policy-note" role="note">
                <strong>Ownership is separate.</strong> A phone is unverified until the configured
                challenge and binding write succeed; saving a contact record does not verify it.
              </p>
              <div className="cm-actions-row">
                <button
                  className="cm-button cm-button-primary"
                  type="submit"
                  disabled={busy || Boolean(uncertain)}
                >
                  {busy ? 'Saving…' : 'Save contact'}
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={() => setDiscardSection('contact')}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </article>
      </div>
      <div className="cm-personal-column cm-personal-column--secondary">
        <article id="c360-addresses" className="cm-card cm-card-wide">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">ADDRESSES</p>
              <h2>Residential and mailing addresses</h2>
            </div>
          </div>
          {!canViewAddress ? (
            <p className="cm-muted">
              Address details are restricted to authorized address viewers.
            </p>
          ) : addresses?.length ? (
            <div className="cm-address-grid">
              {addresses.map((address) => (
                <div className="cm-address-item" key={address.id}>
                  <div className="cm-address-title">
                    <strong>{address.type}</strong>
                    {address.isPrimary && <span className="cm-chip">Primary</span>}
                    {canWriteAddress && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => startAddressEdit(address)}
                        disabled={editorActive || Boolean(uncertain) || busy || !addresses}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  <p>
                    {address.lineOne}
                    {address.lineTwo ? `, ${address.lineTwo}` : ''}
                  </p>
                  <p>
                    {address.city}, {address.state} {address.postalCode || ''}
                  </p>
                  <p>{countryNameForCode(address.country)}</p>
                </div>
              ))}
            </div>
          ) : addressStatus === 404 || addresses?.length === 0 ? (
            <p className="cm-empty-state">No address is recorded.</p>
          ) : (
            <p className="cm-muted">Address information could not be loaded.</p>
          )}
          {canViewAddress && !canWriteAddress && (
            <p className="cm-muted">
              Address corrections require <code>customer.create</code>.
            </p>
          )}
          {addressForm && canWriteAddress && (
            <form
              id="c360-address-editor"
              className="cm-editor-form cm-personal-editor"
              noValidate
              onSubmit={saveAddress}
            >
              <h3>{addressId ? 'Edit address' : 'Add address'}</h3>
              <div className="cm-wizard-field-grid">
                <label htmlFor="c360-address-type">
                  Address type
                  <select
                    id="c360-address-type"
                    value={addressForm.type}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, type: event.target.value as AddressType })
                    }
                    aria-invalid={Boolean(fieldErrors.type)}
                    aria-describedby={fieldErrors.type ? 'c360-address-type-error' : undefined}
                  >
                    <option value="RESIDENTIAL">Residential</option>
                    <option value="BUSINESS">Business</option>
                    <option value="MAILING">Mailing</option>
                  </select>
                  <CustomerFieldError id="c360-address-type-error" message={fieldErrors.type} />
                </label>
                <label htmlFor="c360-address-line-one">
                  Address line 1
                  <input
                    id="c360-address-line-one"
                    value={addressForm.lineOne}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, lineOne: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.lineOne)}
                    aria-describedby={
                      fieldErrors.lineOne ? 'c360-address-line-one-error' : undefined
                    }
                  />
                  <CustomerFieldError
                    id="c360-address-line-one-error"
                    message={fieldErrors.lineOne}
                  />
                </label>
                <label htmlFor="c360-address-line-two">
                  Address line 2
                  <input
                    id="c360-address-line-two"
                    value={addressForm.lineTwo}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, lineTwo: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.lineTwo)}
                    aria-describedby={
                      fieldErrors.lineTwo ? 'c360-address-line-two-error' : undefined
                    }
                  />
                  <CustomerFieldError
                    id="c360-address-line-two-error"
                    message={fieldErrors.lineTwo}
                  />
                </label>
                <label htmlFor="c360-address-city">
                  City
                  <input
                    id="c360-address-city"
                    value={addressForm.city}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, city: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.city)}
                    aria-describedby={fieldErrors.city ? 'c360-address-city-error' : undefined}
                  />
                  <CustomerFieldError id="c360-address-city-error" message={fieldErrors.city} />
                </label>
                <label htmlFor="c360-address-state">
                  State / province
                  <input
                    id="c360-address-state"
                    value={addressForm.state}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, state: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.state)}
                    aria-describedby={fieldErrors.state ? 'c360-address-state-error' : undefined}
                  />
                  <CustomerFieldError id="c360-address-state-error" message={fieldErrors.state} />
                </label>
                <CustomerCountrySelect
                  id="c360-address-country"
                  label="Country"
                  value={addressForm.country}
                  onChange={(value) => setAddressForm({ ...addressForm, country: value })}
                  required
                  error={fieldErrors.country}
                />
                <label htmlFor="c360-address-postal-code">
                  Postal code <span className="cm-optional-indicator">Optional</span>
                  <input
                    id="c360-address-postal-code"
                    value={addressForm.postalCode}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, postalCode: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.postalCode)}
                    aria-describedby={
                      fieldErrors.postalCode ? 'c360-address-postal-code-error' : undefined
                    }
                  />
                  <CustomerFieldError
                    id="c360-address-postal-code-error"
                    message={fieldErrors.postalCode}
                  />
                </label>
                <label className="cm-checkbox-label">
                  <input
                    type="checkbox"
                    checked={addressForm.isPrimary}
                    onChange={(event) =>
                      setAddressForm({ ...addressForm, isPrimary: event.target.checked })
                    }
                  />{' '}
                  Mark as primary
                </label>
              </div>
              <p className="cm-form-help">
                Equivalent duplicate addresses of the same type are rejected. Postal-code validation
                uses the selected country’s rule where available.
              </p>
              {/* C25 — residential/mailing data does not itself establish Proof of Address. */}
              <p className="cm-policy-note" role="note">
                <strong>Save data only.</strong> Residential and mailing data does not itself
                establish Proof of Address; no documentary review or physical visit is approved by
                saving this address.
              </p>
              <div className="cm-actions-row">
                <button
                  className="cm-button cm-button-primary"
                  type="submit"
                  disabled={busy || Boolean(uncertain)}
                >
                  {busy ? 'Saving…' : 'Save address'}
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={() => setDiscardSection('address')}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </article>

        <article id="c360-identity" className="cm-card cm-card-wide">
          <div className="cm-card-heading">
            <div>
              <p className="cm-eyebrow">IDENTITY DOCUMENTS</p>
              <h2>Supported identity metadata</h2>
            </div>
            {canWriteIdentity && (
              <button
                className="cm-button cm-button-secondary"
                type="button"
                onClick={() => startIdentityEdit()}
                disabled={editorActive || Boolean(uncertain) || busy || !identityDocuments}
              >
                Add document
              </button>
            )}
          </div>
          {!canViewIdentity ? (
            <p className="cm-muted">
              Identity data is restricted to roles with{' '}
              <code>customer.view_identity_documents</code>.
            </p>
          ) : identityDocuments?.length ? (
            <ul className="cm-record-list">
              {identityDocuments.map((document) => (
                <li key={document.id}>
                  <div>
                    <strong>{document.type.replaceAll('_', ' ')}</strong>
                    <span className="cm-secondary-line">
                      Issuing country: {countryNameForCode(document.issuingCountry)}
                      {supportsIdentityDates(document.type) && (
                        <>
                          {' · '}
                          {document.issuedAt
                            ? `Issued ${document.issuedAt}`
                            : 'Issue date not recorded'}
                          {' · '}
                          {document.expiresAt
                            ? `Expires ${document.expiresAt}`
                            : 'No expiry recorded'}
                        </>
                      )}
                    </span>
                  </div>
                  <div className="cm-record-actions">
                    <span className="cm-record-value">{document.maskedDocumentNumber}</span>
                    {canWriteIdentity && (
                      <button
                        className="cm-text-button"
                        type="button"
                        onClick={() => startIdentityEdit(document)}
                        disabled={editorActive || Boolean(uncertain) || busy || !identityDocuments}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : identityStatus === 404 || identityDocuments?.length === 0 ? (
            <p className="cm-empty-state">No identity document is recorded.</p>
          ) : (
            <p className="cm-muted">Identity documents could not be loaded.</p>
          )}
          {canViewIdentity && !canWriteIdentity && (
            <p className="cm-muted">
              Identity corrections require <code>kyc.review</code>.
            </p>
          )}
          {identityForm && canWriteIdentity && (
            <form
              id="c360-identity-editor"
              className="cm-editor-form cm-personal-editor"
              noValidate
              onSubmit={saveIdentity}
            >
              <h3>{identityForm.id ? 'Correct identity metadata' : 'Add identity metadata'}</h3>
              <div className="cm-wizard-field-grid">
                <label htmlFor="c360-identity-type">
                  Document type
                  <select
                    id="c360-identity-type"
                    value={identityForm.type}
                    onChange={(event) => {
                      const type = event.target.value as IdentityType;
                      setIdentityForm((current) =>
                        current
                          ? {
                              ...current,
                              type,
                              issuingCountry: isNigeriaIdentityType(type)
                                ? 'NG'
                                : current.issuingCountry,
                            }
                          : current,
                      );
                      setFieldErrors((current) => {
                        const remaining = { ...current };
                        delete remaining.type;
                        return remaining;
                      });
                    }}
                    aria-invalid={Boolean(fieldErrors.type)}
                    aria-describedby={fieldErrors.type ? 'c360-identity-type-error' : undefined}
                  >
                    {getIdentityDocumentTypes(customerType).map((type) => (
                      <option key={type} value={type}>
                        {type.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                  <CustomerFieldError id="c360-identity-type-error" message={fieldErrors.type} />
                </label>
                <label htmlFor="c360-document-number">
                  Document number{' '}
                  {identityForm.id ? (
                    <span className="cm-optional-indicator">Leave blank to keep current</span>
                  ) : (
                    <span className="cm-required-indicator">Required</span>
                  )}
                  <input
                    id="c360-document-number"
                    type="password"
                    autoComplete="off"
                    value={identityForm.documentNumber}
                    onChange={(event) =>
                      setIdentityForm({ ...identityForm, documentNumber: event.target.value })
                    }
                    required={!identityForm.id}
                    aria-invalid={Boolean(fieldErrors.documentNumber)}
                    aria-describedby={
                      fieldErrors.documentNumber ? 'c360-document-number-error' : undefined
                    }
                  />
                  <CustomerFieldError
                    id="c360-document-number-error"
                    message={fieldErrors.documentNumber}
                  />
                </label>
                <CustomerCountrySelect
                  id="c360-identity-country"
                  label="Issuing country"
                  value={identityForm.issuingCountry}
                  onChange={(value) => setIdentityForm({ ...identityForm, issuingCountry: value })}
                  required
                  disabled={isNigeriaIdentityType(identityForm.type)}
                  error={fieldErrors.issuingCountry}
                />
                {supportsIdentityDates(identityForm.type) && (
                  <>
                    <label htmlFor="c360-identity-issued-at">
                      Issue date <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-identity-issued-at"
                        type="date"
                        max={getCustomerCalendarDate()}
                        value={identityForm.issuedAt}
                        onChange={(event) =>
                          setIdentityForm({ ...identityForm, issuedAt: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.issuedAt)}
                        aria-describedby={
                          fieldErrors.issuedAt ? 'c360-identity-issued-at-error' : undefined
                        }
                      />
                      <CustomerFieldError
                        id="c360-identity-issued-at-error"
                        message={fieldErrors.issuedAt}
                      />
                    </label>
                    <label htmlFor="c360-identity-expires-at">
                      Expiry date <span className="cm-optional-indicator">Optional</span>
                      <input
                        id="c360-identity-expires-at"
                        type="date"
                        min={identityForm.issuedAt || undefined}
                        value={identityForm.expiresAt}
                        onChange={(event) =>
                          setIdentityForm({ ...identityForm, expiresAt: event.target.value })
                        }
                        aria-invalid={Boolean(fieldErrors.expiresAt)}
                        aria-describedby={
                          fieldErrors.expiresAt ? 'c360-identity-expires-at-error' : undefined
                        }
                      />
                      <CustomerFieldError
                        id="c360-identity-expires-at-error"
                        message={fieldErrors.expiresAt}
                      />
                    </label>
                  </>
                )}
              </div>
              <p className="cm-form-help">
                Existing identity values are never returned to this form. A new value is optional
                during correction and will be masked in responses and audit records. Metadata entry
                does not verify an identity against an official source. BVN/NIN require exactly 11
                digits, Nigeria as issuing country, and no issue/expiry dates.
              </p>
              {/* C26 — identity metadata is not verification and is handled at field level. */}
              <p className="cm-policy-note" role="note">
                <strong>Metadata is not verification.</strong> Do not present this operation as
                BVN/NIN validation, KYC approval or document authenticity; verification is a
                separate governed process and the identifier is always redacted on export.
              </p>
              <dl
                className="cm-detail-grid cm-sensitive-handling"
                aria-label="Sensitive data handling"
              >
                <div>
                  <dt>Read / edit</dt>
                  <dd>Current field-level authority</dd>
                </div>
                <div>
                  <dt>Evidence export</dt>
                  <dd>Always redacted</dd>
                </div>
                <div>
                  <dt>Verification</dt>
                  <dd>Separate governed process</dd>
                </div>
              </dl>
              <div className="cm-actions-row">
                <button
                  className="cm-button cm-button-primary"
                  type="submit"
                  disabled={busy || Boolean(uncertain)}
                >
                  {busy ? 'Saving…' : 'Save identity details'}
                </button>
                <button
                  className="cm-button cm-button-secondary"
                  type="button"
                  onClick={() => setDiscardSection('identity')}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          {/* C03 — the frame's identity card carries the private-preferences note. */}
          <p className="cm-policy-note" role="note" aria-label="Customer preferences are private">
            <strong>Customer preferences are private.</strong> Workforce access does not grant
            editing of customer-controlled preferences.
          </p>
        </article>
      </div>
      {/* C03 — the approved frame's bottom action row; each action is the same guarded handler
          as its card-header button, duplicated here for the frame's footer placement. */}
      <div className="cm-card cm-card-wide cm-c03-action-row">
        <p className="cm-muted-copy">
          Design preview · no request is sent until an action is saved.
        </p>
        <div className="cm-actions-row">
          {canViewProfile && canWriteProfile && !profileEditing && (
            <button
              className="cm-button cm-button-secondary"
              type="button"
              disabled={
                editorActive || Boolean(uncertain) || busy || (!profile && profileStatus !== 404)
              }
              onClick={() => {
                if (
                  editorActive ||
                  uncertain ||
                  busyRef.current ||
                  (!profile && profileStatus !== 404)
                )
                  return;
                setProfileForm(profileFormFrom(profile));
                setFieldErrors({});
                setSavedSection(null);
                setProfileEditing(true);
              }}
            >
              {profile ? 'Edit profile' : 'Add profile'}
            </button>
          )}
          {canWriteContacts && (
            <button
              className="cm-button cm-button-secondary"
              type="button"
              onClick={() => startContactEdit()}
              disabled={editorActive || Boolean(uncertain) || busy || !contacts}
            >
              Add contact
            </button>
          )}
          {canWriteAddress && (
            <button
              className="cm-button cm-button-secondary"
              type="button"
              onClick={() => startAddressEdit()}
              disabled={editorActive || Boolean(uncertain) || busy || !addresses}
            >
              Add address
            </button>
          )}
          {canWriteIdentity && (
            <button
              className="cm-button cm-button-secondary"
              type="button"
              onClick={() => startIdentityEdit()}
              disabled={editorActive || Boolean(uncertain) || busy || !identityDocuments}
            >
              Add identity metadata
            </button>
          )}
        </div>
      </div>
      {/* Customer Communication & Account Preferences — customer self-service only; workforce access not authorized */}
      <article
        id="c360-preferences"
        className="cm-card cm-card-wide"
        data-testid="customer-preferences-card"
      >
        <div className="cm-card-header">
          <div>
            <h4>Communication &amp; account preferences</h4>
            <p className="cm-card-subtitle">
              Customer-controlled notification, security alert, language, and theme settings.
            </p>
          </div>
          <span className="cm-badge">Restricted</span>
        </div>

        <p className="cm-muted-copy" data-testid="customer-preferences-restricted">
          Customer preferences are restricted to authenticated customers accessing their own
          records. Workforce preference access is not authorized.
        </p>
      </article>
    </div>
  );
};
