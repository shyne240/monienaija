import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Arena 9 — Monnify banking credential profiles (Sandbox and Live) for Admin Web settings.
 *
 * Why this exists, and why it is not a new governance model:
 *
 * `banking_provider_configuration_versions` already records *which provider, which environment, which
 * capabilities* an institution has had independently approved. It deliberately does not hold
 * credentials — correctly, because a version row is permanent history and a password is not history.
 * What was missing was somewhere for an operator to actually *enter* the Monnify keys, and a way for
 * the adapter to read the approved ones instead of `process.env` at boot.
 *
 * This migration adds exactly that, mirroring the accepted Prembly credential governance
 * (`1785753600507`) rather than inventing a second shape: one row per (provider, environment),
 * optimistic version, an encrypted envelope that is never a raw credential, and a masked fingerprint
 * that is safe to render in a screen or an audit record.
 *
 * Two properties are enforced in the database, not merely in the service:
 *
 *  1. **The runtime role can only read.** `monienaija_runtime` gets SELECT and nothing else, so a
 *     compromised application process cannot rewrite a credential row directly. Writes come from
 *     `monienaija_authority_core`, reached only through the governance service's protected path.
 *  2. **A credential change is only ever published by an approved proposal.** The trigger below
 *     refuses any change whose `last_proposal_id` is not an APPROVED proposal for the same provider
 *     and environment. That means even a bug in the service cannot silently activate a credential
 *     an independent checker never saw.
 *
 * Nothing is seeded with a credential. Both environments start configured=false, which is the honest
 * starting state: approving a row cannot manufacture a Monnify entitlement that does not exist.
 */
export class BankingCredentialProfiles1785753600920 implements MigrationInterface {
  name = 'BankingCredentialProfiles1785753600920';

  async up(q: QueryRunner): Promise<void> {
    // ------------------------------------------------- credential change proposals
    // A credential change gets its own proposal table rather than reusing the capability proposal
    // table: that table's payload is a capability declaration, and overloading it with an encrypted
    // envelope would put secret material in a row that review screens read as configuration.
    await q.query(`CREATE TABLE banking_provider_credential_proposals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id uuid NOT NULL UNIQUE,
      provider_key varchar(32) NOT NULL CHECK(provider_key ~ '^[A-Z][A-Z0-9_]{2,31}$'),
      environment varchar(16) NOT NULL CHECK(environment IN ('sandbox','production')),
      operation varchar(8) NOT NULL CHECK(operation IN ('SET','CLEAR')),
      -- The encrypted envelope. This is the ONLY place a proposed secret lives, and it is never
      -- readable through the runtime role's own writes — only authority_core publishes it.
      credential_change jsonb NOT NULL,
      credential_bundle_fingerprint char(64)
        CHECK(credential_bundle_fingerprint IS NULL
          OR credential_bundle_fingerprint ~ '^[0-9a-f]{64}$'),
      expected_version integer NOT NULL CHECK(expected_version >= 0),
      fingerprint char(64) NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
      reason varchar(500) NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),
      maker_id varchar(160) NOT NULL,
      maker_session_id uuid NOT NULL,
      state varchar(16) NOT NULL DEFAULT 'REQUESTED'
        CHECK(state IN ('REQUESTED','APPROVED','REJECTED')),
      checker_id varchar(160),
      checker_session_id uuid,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      -- Short-lived, like every other governed proposal in this system: a stale approval is a
      -- credential substituted after review.
      expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 minutes',
      decided_at timestamptz,
      CHECK ((state = 'REQUESTED' AND checker_id IS NULL AND decided_at IS NULL)
          OR (state IN ('APPROVED','REJECTED') AND checker_id IS NOT NULL AND decided_at IS NOT NULL))
    )`);
    await q.query(
      `CREATE INDEX banking_credential_proposals_env_idx
         ON banking_provider_credential_proposals(environment, created_at DESC)`,
    );

    // A decided proposal is immutable: re-deciding would let a checker silently flip a rejection.
    await q.query(`CREATE FUNCTION protected_authority.banking_credential_proposal_guard()
      RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Banking credential proposals are never deleted';
        END IF;
        IF TG_OP = 'UPDATE' THEN
          IF OLD.state <> 'REQUESTED' AND NEW.state IS DISTINCT FROM OLD.state THEN
            RAISE EXCEPTION 'A decided banking credential proposal is immutable';
          END IF;
          IF NEW.request_id <> OLD.request_id OR NEW.environment <> OLD.environment
             OR NEW.operation <> OLD.operation OR NEW.expected_version <> OLD.expected_version
             OR NEW.fingerprint <> OLD.fingerprint
             OR NEW.credential_change::text <> OLD.credential_change::text
             OR NEW.maker_id <> OLD.maker_id THEN
            RAISE EXCEPTION 'Banking credential proposal payload is immutable';
          END IF;
        END IF;
        RETURN NEW;
      END $fn$`);
    await q.query(
      `ALTER FUNCTION protected_authority.banking_credential_proposal_guard() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.banking_credential_proposal_guard() FROM PUBLIC`,
    );
    await q.query(
      `GRANT EXECUTE ON FUNCTION protected_authority.banking_credential_proposal_guard() TO monienaija_authority_core`,
    );
    await q.query(`CREATE TRIGGER banking_credential_proposals_guard
      BEFORE UPDATE OR DELETE ON banking_provider_credential_proposals
      FOR EACH ROW EXECUTE FUNCTION protected_authority.banking_credential_proposal_guard()`);

    // ------------------------------------------------------- protected decision log
    await q.query(`CREATE TABLE protected_authority.banking_credential_decisions (
      proposal_id uuid PRIMARY KEY,
      expected_version integer NOT NULL,
      decision varchar(16) NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
      maker_principal_id varchar(160) NOT NULL,
      maker_session_id uuid NOT NULL,
      checker_principal_id varchar(160) NOT NULL,
      checker_session_id uuid NOT NULL,
      assurance_level varchar(16) NOT NULL CHECK(assurance_level='MFA'),
      decided_at timestamptz NOT NULL,
      CHECK (maker_principal_id <> checker_principal_id)
    )`);
    // The runtime role must not be able to write its own approval verdict.
    await q.query(`REVOKE ALL ON protected_authority.banking_credential_decisions FROM PUBLIC`);
    await q.query(
      `GRANT SELECT,INSERT ON protected_authority.banking_credential_decisions TO monienaija_authority_core`,
    );

    // ------------------------------------------------------------- credential rows
    await q.query(`CREATE TABLE banking_provider_credentials (
      provider_key varchar(32) NOT NULL CHECK(provider_key ~ '^[A-Z][A-Z0-9_]{2,31}$'),
      environment varchar(16) NOT NULL CHECK(environment IN ('sandbox','production')),
      version integer NOT NULL DEFAULT 0 CHECK(version >= 0),
      -- The encrypted envelope is the ONLY place a secret lives. Never a plaintext column.
      encrypted_api_key text,
      key_version varchar(64),
      -- Masked tail only, e.g. '****7f3a'. Renderable in a screen; useless as a credential.
      api_key_fingerprint varchar(16),
      encrypted_secret_key text,
      secret_key_version varchar(64),
      secret_key_fingerprint varchar(16),
      encrypted_client_secret text,
      client_secret_version varchar(64),
      client_secret_fingerprint varchar(16),
      -- Contract code and disbursement wallet number are identifiers, not secrets, but they are
      -- still financial routing facts: they are stored plainly for comparison and shown masked.
      contract_code varchar(64),
      disbursement_source_account_number varchar(32),
      -- Non-credential profile settings that the adapter needs to be constructed.
      api_host varchar(128) NOT NULL CHECK(api_host IN ('sandbox.monnify.com','api.monnify.com')),
      last_proposal_id uuid REFERENCES banking_provider_credential_proposals(id) ON DELETE SET NULL,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY(provider_key, environment),
      -- Either the row holds a complete, well-formed credential set, or it holds none at all.
      -- A half-written credential set is the failure mode that produces a 401 in production.
      --
      -- Written with num_nonnulls rather than the more natural-looking
      -- "(a IS NULL AND b IS NULL) OR (...)": in SQL a CHECK passes when the predicate evaluates to
      -- NULL, so a NULL AND true branch would let a partially-written row through. This form is
      -- total: every branch is true or false, never NULL.
      CHECK (
        (num_nonnulls(encrypted_api_key, key_version, api_key_fingerprint,
                      encrypted_secret_key, secret_key_version, secret_key_fingerprint,
                      encrypted_client_secret, client_secret_version, client_secret_fingerprint,
                      contract_code) = 0)
        OR
        (num_nonnulls(encrypted_api_key, key_version, api_key_fingerprint,
                      encrypted_secret_key, secret_key_version, secret_key_fingerprint,
                      encrypted_client_secret, client_secret_version, client_secret_fingerprint,
                      contract_code) = 10
         AND version > 0
         AND encrypted_api_key LIKE 'MNBK%'
         AND key_version ~ '^[A-Za-z0-9._-]{1,64}$'
         AND api_key_fingerprint ~ '^[*]{4}[A-Za-z0-9_-]{4}$'
         AND encrypted_secret_key LIKE 'MNBK%'
         AND secret_key_version ~ '^[A-Za-z0-9._-]{1,64}$'
         AND secret_key_fingerprint ~ '^[*]{4}[A-Za-z0-9_-]{4}$'
         AND encrypted_client_secret LIKE 'MNBK%'
         AND client_secret_version ~ '^[A-Za-z0-9._-]{1,64}$'
         AND client_secret_fingerprint ~ '^[*]{4}[A-Za-z0-9_-]{4}$'
         AND contract_code ~ '^[A-Za-z0-9_-]{4,64}$')
      ),
      -- The host is pinned per environment. A sandbox row physically cannot name the live host,
      -- so "sandbox dials live" is impossible below the application layer as well as inside it.
      CHECK ((environment = 'sandbox' AND api_host = 'sandbox.monnify.com')
          OR (environment = 'production' AND api_host = 'api.monnify.com')),
      CHECK (disbursement_source_account_number IS NULL
        OR disbursement_source_account_number ~ '^[0-9]{6,32}$')
    )`);

    await q.query(`INSERT INTO banking_provider_credentials(provider_key,environment,api_host)
      VALUES ('MONNIFY','sandbox','sandbox.monnify.com'),
             ('MONNIFY','production','api.monnify.com')`);

    // ------------------------------------------------- guarded credential mutation
    await q.query(`CREATE FUNCTION protected_authority.banking_provider_credential_guard()
      RETURNS trigger LANGUAGE plpgsql AS $fn$
      DECLARE
        proposal_state varchar(16);
        proposal_provider varchar(32);
        proposal_environment varchar(16);
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Banking provider credentials are never deleted; clear them instead';
        END IF;
        IF TG_OP = 'INSERT' THEN
          -- The two seeded rows are the only inserts, and they carry no credential.
          IF NEW.version <> 0 OR NEW.encrypted_api_key IS NOT NULL
             OR NEW.encrypted_secret_key IS NOT NULL OR NEW.encrypted_client_secret IS NOT NULL
             OR NEW.contract_code IS NOT NULL THEN
            RAISE EXCEPTION 'A banking credential row must be created empty and then approved';
          END IF;
          RETURN NEW;
        END IF;

        -- Identity of the row is immutable; a credential cannot become a different environment.
        IF NEW.provider_key <> OLD.provider_key OR NEW.environment <> OLD.environment
           OR NEW.api_host <> OLD.api_host THEN
          RAISE EXCEPTION 'Banking credential identity and pinned host are immutable';
        END IF;

        IF NEW.version <> OLD.version + 1 THEN
          RAISE EXCEPTION 'Banking credential version must advance by exactly one';
        END IF;

        -- The whole point: a write must cite an APPROVED proposal for THIS provider/environment.
        IF NEW.last_proposal_id IS NULL OR NEW.last_proposal_id IS NOT DISTINCT FROM OLD.last_proposal_id THEN
          RAISE EXCEPTION 'A banking credential change requires its own approved proposal';
        END IF;
        SELECT state,provider_key,environment
          INTO proposal_state,proposal_provider,proposal_environment
          FROM banking_provider_credential_proposals WHERE id = NEW.last_proposal_id;
        IF proposal_state IS DISTINCT FROM 'APPROVED' THEN
          RAISE EXCEPTION 'Banking credential change cites a proposal that is not APPROVED';
        END IF;
        IF proposal_provider <> NEW.provider_key OR proposal_environment <> NEW.environment THEN
          RAISE EXCEPTION 'Banking credential change cites a proposal for a different provider or environment';
        END IF;

        RETURN NEW;
      END $fn$`);

    await q.query(
      `ALTER FUNCTION protected_authority.banking_provider_credential_guard() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.banking_provider_credential_guard() FROM PUBLIC`,
    );
    await q.query(
      `GRANT EXECUTE ON FUNCTION protected_authority.banking_provider_credential_guard() TO monienaija_authority_core`,
    );

    await q.query(`CREATE TRIGGER banking_provider_credentials_guard
      BEFORE INSERT OR UPDATE OR DELETE ON banking_provider_credentials
      FOR EACH ROW EXECUTE FUNCTION protected_authority.banking_provider_credential_guard()`);

    // Proposal rows: the runtime role reads its own history but writes only through authority_core.
    await q.query(`GRANT SELECT ON banking_provider_credential_proposals TO monienaija_runtime`);
    await q.query(
      `REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON banking_provider_credential_proposals FROM PUBLIC,monienaija_runtime`,
    );
    await q.query(
      `GRANT SELECT,INSERT,UPDATE ON banking_provider_credential_proposals TO monienaija_authority_core`,
    );

    // The runtime role may read (to construct the adapter) and may never write.
    await q.query(`GRANT SELECT ON banking_provider_credentials TO monienaija_runtime`);
    await q.query(
      `REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON banking_provider_credentials FROM PUBLIC,monienaija_runtime`,
    );
    await q.query(
      `GRANT SELECT,INSERT,UPDATE ON banking_provider_credentials TO monienaija_authority_core`,
    );

    const auditTable = (await q.query(
      `SELECT to_regclass(format('%I.%I',current_schema(),'audit_events')) IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;
    if (auditTable[0]?.present) {
      await q.query(`GRANT SELECT,INSERT ON audit_events TO monienaija_authority_core`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    const rows = (await q.query(`SELECT
      EXISTS(SELECT 1 FROM banking_provider_credentials
             WHERE version > 0 OR encrypted_api_key IS NOT NULL)
         OR EXISTS(SELECT 1 FROM banking_provider_credential_proposals) AS has_credentials`)) as Array<{
      has_credentials: boolean;
    }>;
    if (rows[0]?.has_credentials) {
      // Removing this table would destroy the only record of which credential version was live.
      throw new Error('Refusing to remove banking credential history');
    }
    await q.query(
      `DROP TRIGGER IF EXISTS banking_provider_credentials_guard ON banking_provider_credentials`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS protected_authority.banking_provider_credential_guard()`,
    );
    await q.query(`DROP TABLE IF EXISTS banking_provider_credentials`);
    await q.query(
      `DROP TRIGGER IF EXISTS banking_credential_proposals_guard ON banking_provider_credential_proposals`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS protected_authority.banking_credential_proposal_guard()`,
    );
    await q.query(`DROP TABLE IF EXISTS protected_authority.banking_credential_decisions`);
    await q.query(`DROP TABLE IF EXISTS banking_provider_credential_proposals`);
  }
}
