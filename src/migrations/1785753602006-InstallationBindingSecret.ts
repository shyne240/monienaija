import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 — installation binding secret.
 *
 * Replaces "presenting the FCM token" as the proof that authorizes a CROSS-OWNER destination
 * reassignment. A token is a bearer secret that leaks; a binding secret is a credential with
 * rotatable, single-use semantics.
 *
 * Two verifier columns, chosen by client class:
 *
 *   installation_binding_hash    native clients (Android). The client stores the raw secret in the
 *                                platform keystore, where it is non-exportable in practice.
 *
 *   installation_binding_webauthn  browser clients. A browser has no platform keystore — pretending
 *                                otherwise is how "secure storage" claims become false — so the
 *                                verifier is a public key. The private key is generated as a
 *                                non-extractable WebCrypto key in the browser, which is the closest
 *                                honest equivalent.
 *
 * Only a hash is ever stored server-side; the raw secret never leaves the registration response,
 * and is never written to logs, listings or notification payloads.
 */
export class InstallationBindingSecret1785753602006 implements MigrationInterface {
  name = 'InstallationBindingSecret1785753602006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD COLUMN installation_binding_hash char(64),
         ADD COLUMN installation_binding_webauthn text,
         ADD COLUMN installation_binding_rotated_at timestamptz,
         ADD COLUMN installation_binding_issued_at timestamptz,
         ADD CONSTRAINT chk_push_binding_hash_format CHECK (
           installation_binding_hash IS NULL
           OR installation_binding_hash ~ '^[0-9a-f]{64}$'),
         -- A single row carries exactly one KIND of verifier. Two would leave the authentication
         -- path ambiguous, which is precisely the class of bug this column set exists to prevent.
         ADD CONSTRAINT chk_push_binding_single_verifier CHECK (
           installation_binding_hash IS NULL OR installation_binding_webauthn IS NULL)`,
    );

    // The existing CHECK is a closed vocabulary, so the new reason must be added to it rather than
    // smuggled in as a free string.
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS push_device_tokens_revoked_reason_check`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT push_device_tokens_revoked_reason_check CHECK (
           revoked_reason IS NULL OR revoked_reason IN (
             'USER_LOGOUT','ACCOUNT_SWITCH','TOKEN_ROTATED','PROVIDER_INVALID_TOKEN',
             'SESSION_EXPIRED','ADMIN_REVOKED','BINDING_REPLACED'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS push_device_tokens_revoked_reason_check`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT push_device_tokens_revoked_reason_check CHECK (
           revoked_reason IS NULL OR revoked_reason IN (
             'USER_LOGOUT','ACCOUNT_SWITCH','TOKEN_ROTATED','PROVIDER_INVALID_TOKEN',
             'SESSION_EXPIRED','ADMIN_REVOKED'))`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         DROP CONSTRAINT IF EXISTS chk_push_binding_single_verifier,
         DROP CONSTRAINT IF EXISTS chk_push_binding_hash_format,
         DROP COLUMN IF EXISTS installation_binding_issued_at,
         DROP COLUMN IF EXISTS installation_binding_rotated_at,
         DROP COLUMN IF EXISTS installation_binding_webauthn,
         DROP COLUMN IF EXISTS installation_binding_hash`,
    );
  }
}
