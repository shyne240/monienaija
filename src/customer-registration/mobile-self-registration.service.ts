import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { QueryFailedError } from 'typeorm';

import {
  isIsoCountryCode,
  isValidCustomerName,
  isValidDateOfBirth,
  isValidEmailAddress,
  normalizeCustomerText,
  normalizeEmailAddress,
  normalizeIsoCountryCode,
  validateAddressFields,
  validateProfileFields,
} from '../customer/customer-validation';
import { maskCustomerReference } from '../customer/customer-privacy';
import { CUSTOMER_ONBOARDING_AUDIENCE } from '../kyc-verification/kyc-customer-session-validator';
import { UUID } from '../kyc-verification/kyc-orchestrator';
import { hashMobileSecret } from '../kyc-verification/kyc-synthetic-credentials.service';
import { KycFoundationError } from '../kyc-verification/kyc.types';
import type { AuditService } from '../operations/audit.service';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export interface SelfRegistrationCommand {
  sessionId: string;
  authorization: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  dateOfBirth: string;
  email?: string;
  addressLineOne: string;
  addressLineTwo?: string;
  city: string;
  state: string;
  country?: string;
  postalCode?: string;
  passcode: string;
  passcodeConfirmation: string;
  pin: string;
  pinConfirmation: string;
}

export interface SelfRegistrationResult {
  customerId: string;
  referenceMasked: string;
  status: 'DRAFT';
  accessToken: string;
  sessionId: string;
  audience: typeof CUSTOMER_ONBOARDING_AUDIENCE;
  expiresAt: string;
}

/**
 * Governed mobile self-registration front door for a verified phone that owns no customer yet.
 *
 * Creates ONLY a non-synthetic DRAFT customer (`is_synthetic = false`), active individual profile,
 * verified primary phone contact (proven by the registration session's OTP), primary residential
 * address, mobile-OTP-bound passcode + transaction PIN, and a 15-minute `customer-onboarding`
 * session so the customer can record real consent and run governed BVN/NIN verification.
 *
 * Never sets `ACTIVE`, never approves a KYC tier, never creates a wallet, and never issues a
 * `customer-api` financial session.
 */
export class MobileSelfRegistrationService {
  constructor(
    private readonly db: DataSource,
    private readonly audit: AuditService,
  ) {}

  async register(command: SelfRegistrationCommand): Promise<SelfRegistrationResult> {
    if (!UUID.test(command.sessionId) || !TOKEN.test(command.authorization)) {
      throw new KycFoundationError('BLOCKED');
    }
    if (
      !/^\d{6}$/.test(command.passcode) ||
      command.passcode !== command.passcodeConfirmation ||
      !/^\d{6}$/.test(command.pin) ||
      command.pin !== command.pinConfirmation ||
      command.pin === command.passcode
    ) {
      throw new KycFoundationError('INVALID');
    }

    const firstName = normalizeCustomerText(command.firstName ?? '');
    const middleName = normalizeCustomerText(command.middleName ?? '');
    const lastName = normalizeCustomerText(command.lastName ?? '');
    const dateOfBirth = normalizeCustomerText(command.dateOfBirth ?? '');
    const displayName = [firstName, middleName, lastName].filter(Boolean).join(' ');
    const country = normalizeIsoCountryCode(command.country ?? 'NG') ?? '';

    const profileErrors = validateProfileFields(
      {
        customerType: 'INDIVIDUAL',
        displayName,
        legalName: displayName,
        firstName,
        middleName: middleName || null,
        lastName,
        dateOfBirth,
        nationality: 'NG',
      },
      { requireDisplayName: true },
    );
    if (
      Object.keys(profileErrors).length > 0 ||
      !firstName ||
      !isValidCustomerName(firstName, 100) ||
      !lastName ||
      !isValidCustomerName(lastName, 100) ||
      !isValidDateOfBirth(dateOfBirth)
    ) {
      throw new KycFoundationError('INVALID');
    }

    const rawEmail = normalizeCustomerText(command.email ?? '');
    const normalizedEmail = rawEmail ? normalizeEmailAddress(rawEmail) : null;
    if (rawEmail && !isValidEmailAddress(rawEmail)) {
      throw new KycFoundationError('INVALID');
    }

    const lineOne = normalizeCustomerText(command.addressLineOne ?? '');
    const lineTwo = normalizeCustomerText(command.addressLineTwo ?? '');
    const city = normalizeCustomerText(command.city ?? '');
    const state = normalizeCustomerText(command.state ?? '');
    const postalCode = normalizeCustomerText(command.postalCode ?? '');
    const addressErrors = validateAddressFields({
      type: 'RESIDENTIAL',
      lineOne,
      lineTwo: lineTwo || null,
      city,
      state,
      country,
      postalCode: postalCode || null,
    });
    if (Object.keys(addressErrors).length > 0 || !isIsoCountryCode(country)) {
      throw new KycFoundationError('INVALID');
    }

    const [passcodeHash, pinHash] = await Promise.all([
      hashMobileSecret(command.passcode),
      hashMobileSecret(command.pin),
    ]);

    try {
      return await this.db.transaction(async (m) => {
        const sessions = await m.query<Array<{ phone: string }>>(
          `SELECT phone FROM kyc_registration_sessions
            WHERE id=$1 AND authorization_hash=$2 AND status='VERIFIED'
              AND verified_at IS NOT NULL AND expires_at>clock_timestamp()
            FOR UPDATE`,
          [command.sessionId, digest(command.authorization)],
        );
        const session = sessions[0];
        if (!session) throw new KycFoundationError('BLOCKED');

        const phone = session.phone;
        if (!/^[789]\d{9}$/.test(phone)) throw new KycFoundationError('BLOCKED');

        const existingPhoneOwners = await m.query<Array<{ id: string }>>(
          `SELECT c.id FROM customer_contact_methods p
             JOIN customers c ON c.id=p.customer_id
            WHERE p.type='PHONE' AND p.normalized_value=$1 AND p.deleted_at IS NULL
              AND c.deleted_at IS NULL
            LIMIT 1`,
          [phone],
        );
        if (existingPhoneOwners.length > 0) {
          throw new KycFoundationError('CONFLICT');
        }
        if (normalizedEmail) {
          const existingEmailOwners = await m.query<Array<{ id: string }>>(
            `SELECT c.id FROM customer_contact_methods e
               JOIN customers c ON c.id=e.customer_id
              WHERE e.type='EMAIL' AND e.normalized_value=$1 AND e.deleted_at IS NULL
                AND c.deleted_at IS NULL
              LIMIT 1`,
            [normalizedEmail],
          );
          if (existingEmailOwners.length > 0) {
            throw new KycFoundationError('CONFLICT');
          }
        }

        const consumed = await m.query<Array<{ id: string }>>(
          `WITH consumed AS (
             UPDATE kyc_registration_sessions
                SET status='REVOKED', authorization_hash=NULL, revoked_at=clock_timestamp()
              WHERE id=$1 AND status='VERIFIED' AND expires_at>clock_timestamp()
              RETURNING id
           ) SELECT id FROM consumed`,
          [command.sessionId],
        );
        if (!consumed[0]) throw new KycFoundationError('BLOCKED');

        const customerId = randomUUID();
        const reference = `mn-${phone}-${randomBytes(3).toString('hex')}`;
        await m.query(
          `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status, is_synthetic)
           VALUES ($1, $2, 'INDIVIDUAL', 'DRAFT', 'NONE', 'NOT_STARTED', false)`,
          [customerId, reference],
        );

        const profileId = randomUUID();
        await m.query(
          `INSERT INTO customer_profiles
             (id, customer_id, display_name, legal_name, first_name, middle_name, last_name, date_of_birth, nationality, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'NG', true)`,
          [
            profileId,
            customerId,
            displayName,
            displayName,
            firstName,
            middleName || null,
            lastName,
            dateOfBirth,
          ],
        );

        const phoneContactId = randomUUID();
        await m.query(
          `INSERT INTO customer_contact_methods
             (id, customer_id, type, value, normalized_value, is_primary, verified_at)
           VALUES ($1, $2, 'PHONE', $3, $4, true, clock_timestamp())`,
          [phoneContactId, customerId, `+234${phone}`, phone],
        );

        if (normalizedEmail) {
          await m.query(
            `INSERT INTO customer_contact_methods
               (id, customer_id, type, value, normalized_value, is_primary)
             VALUES ($1, $2, 'EMAIL', $3, $4, true)`,
            [randomUUID(), customerId, normalizedEmail, normalizedEmail],
          );
        }

        const addressId = randomUUID();
        await m.query(
          `INSERT INTO customer_addresses
             (id, customer_id, type, line_one, line_two, city, state, country, postal_code, is_primary)
           VALUES ($1, $2, 'RESIDENTIAL', $3, $4, $5, $6, $7, $8, true)`,
          [
            addressId,
            customerId,
            lineOne,
            lineTwo || null,
            city,
            state,
            country,
            postalCode || null,
          ],
        );

        const credentialId = randomUUID();
        await m.query(
          `INSERT INTO customer_authentication_credentials
             (id, customer_id, password_hash, hash_algorithm, password_version, password_changed_at, status, mobile_otp_required)
           VALUES ($1, $2, $3, 'PBKDF2', 1, clock_timestamp(), 'ACTIVE', true)`,
          [credentialId, customerId, passcodeHash],
        );
        await m.query(
          `INSERT INTO password_histories
             (id, credential_id, password_hash, hash_algorithm, password_version, action, changed_at)
           VALUES ($1, $2, $3, 'PBKDF2', 1, 'CREATED', clock_timestamp())`,
          [randomUUID(), credentialId, passcodeHash],
        );

        const pinId = randomUUID();
        await m.query(
          `INSERT INTO customer_transaction_pins
             (id, customer_id, pin_hash, hash_algorithm, pin_version, last_changed_at)
           VALUES ($1, $2, $3, 'PBKDF2', 1, clock_timestamp())`,
          [pinId, customerId, pinHash],
        );

        const accessToken = randomBytes(32).toString('base64url');
        const onboardingSessionId = randomUUID();
        const issued = await m.query<Array<{ expires_at: Date }>>(
          `INSERT INTO authentication_sessions
             (id, customer_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at, onboarding_password_version)
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE', clock_timestamp(), clock_timestamp() + make_interval(secs => 900), clock_timestamp(), 1)
           RETURNING expires_at`,
          [
            onboardingSessionId,
            customerId,
            credentialId,
            digest(accessToken),
            CUSTOMER_ONBOARDING_AUDIENCE,
          ],
        );

        await this.audit.record(m, {
          entityType: 'CUSTOMER',
          entityId: customerId,
          action: 'MOBILE_SELF_REGISTERED_DRAFT',
          actor: 'MOBILE_ONBOARDING',
          newValues: {
            customerId,
            status: 'DRAFT',
            isSynthetic: false,
            verifiedPrimaryPhone: true,
          },
        });
        await this.audit.record(m, {
          entityType: 'AUTHENTICATION_SESSION',
          entityId: onboardingSessionId,
          action: 'SESSION_ISSUED',
          actor: 'MOBILE_ONBOARDING',
          newValues: { customerId, audience: CUSTOMER_ONBOARDING_AUDIENCE },
        });

        return {
          customerId,
          referenceMasked: maskCustomerReference(reference),
          status: 'DRAFT',
          accessToken,
          sessionId: onboardingSessionId,
          audience: CUSTOMER_ONBOARDING_AUDIENCE,
          expiresAt: issued[0]!.expires_at.toISOString(),
        };
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new KycFoundationError('CONFLICT');
      }
      throw error;
    }
  }
}
