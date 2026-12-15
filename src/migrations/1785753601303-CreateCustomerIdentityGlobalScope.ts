import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Storage foundation only: no route or service grants or consumes this evidence yet.
 * Issuance remains contained until protected maker/checker validation, revocation,
 * audit and request-time enforcement are implemented and verified.
 */
export class CreateCustomerIdentityGlobalScope1785753601303 implements MigrationInterface {
  name = 'CreateCustomerIdentityGlobalScope1785753601303';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE protected_authority.customer_identity_global_assignments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      principal_id varchar(160) NOT NULL CHECK (length(btrim(principal_id)) > 0),
      reason varchar(500) NOT NULL CHECK (length(btrim(reason)) > 0),
      maker_principal_id varchar(160) NOT NULL CHECK (length(btrim(maker_principal_id)) > 0),
      checker_principal_id varchar(160) NOT NULL CHECK (length(btrim(checker_principal_id)) > 0),
      approval_id uuid NOT NULL UNIQUE REFERENCES public.privileged_action_approvals(id) ON DELETE RESTRICT,
      valid_from timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      revoked_by varchar(160),
      revocation_reason varchar(500),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK (maker_principal_id = btrim(maker_principal_id)),
      CHECK (checker_principal_id = btrim(checker_principal_id)),
      CHECK (principal_id = btrim(principal_id)),
      CHECK (maker_principal_id <> checker_principal_id),
      CHECK (expires_at > valid_from AND expires_at <= valid_from + interval '24 hours'),
      CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL)
          OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revocation_reason IS NOT NULL
              AND length(btrim(revoked_by)) > 0 AND length(btrim(revocation_reason)) > 0))
    )`);
    await q.query(
      `ALTER TABLE protected_authority.customer_identity_global_assignments OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON protected_authority.customer_identity_global_assignments FROM PUBLIC, monienaija_runtime`,
    );
    await q.query(
      `CREATE INDEX idx_customer_identity_global_principal ON protected_authority.customer_identity_global_assignments (principal_id, expires_at) WHERE revoked_at IS NULL`,
    );
    // Reserve this action at the same protected boundary as the existing checker actions.
    // Runtime retains read visibility but cannot insert, update or delete its approvals.
    for (const [command, clause] of [
      ['INSERT', `WITH CHECK (action_type <> 'CUSTOMER_IDENTITY_GLOBAL_GRANT')`],
      [
        'UPDATE',
        `USING (action_type <> 'CUSTOMER_IDENTITY_GLOBAL_GRANT') WITH CHECK (action_type <> 'CUSTOMER_IDENTITY_GLOBAL_GRANT')`,
      ],
      ['DELETE', `USING (action_type <> 'CUSTOMER_IDENTITY_GLOBAL_GRANT')`],
    ] as const) {
      await q.query(`CREATE POLICY customer_identity_global_runtime_${command.toLowerCase()}
        ON public.privileged_action_approvals AS RESTRICTIVE FOR ${command} TO monienaija_runtime ${clause}`);
    }
    await q.query(`CREATE FUNCTION protected_authority.customer_identity_approval_guard()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,protected_authority AS $$
      DECLARE d protected_authority.checker_decisions%ROWTYPE;
              c protected_authority.approval_consumptions%ROWTYPE;
      BEGIN
        IF TG_OP = 'UPDATE' AND OLD.action_type = 'CUSTOMER_IDENTITY_GLOBAL_GRANT' AND
           NEW.action_type IS DISTINCT FROM OLD.action_type THEN
          RAISE EXCEPTION 'Protected action type immutable' USING ERRCODE='55000';
        END IF;
        IF NEW.action_type <> 'CUSTOMER_IDENTITY_GLOBAL_GRANT' THEN RETURN NEW; END IF;
        IF TG_OP = 'INSERT' THEN
          IF NEW.status <> 'REQUESTED' OR NEW.required_assurance <> 'MFA' OR NEW.requester_session_id IS NULL
             OR NEW.is_emergency OR NEW.approved_by IS NOT NULL OR NEW.consumed_at IS NOT NULL OR NEW.approver_session_id IS NOT NULL THEN
            RAISE EXCEPTION 'Protected approval must start requested' USING ERRCODE='55000';
          END IF;
          RETURN NEW;
        END IF;
        IF ROW(NEW.action_type, NEW.resource_type, NEW.resource_id, NEW.customer_id,
          NEW.action_fingerprint, NEW.policy, NEW.approval_scope, NEW.required_assurance,
          NEW.requester_principal_id, NEW.requester_session_id, NEW.reason, NEW.is_emergency, NEW.requested_at, NEW.expires_at)
          IS DISTINCT FROM ROW(OLD.action_type, OLD.resource_type, OLD.resource_id, OLD.customer_id,
          OLD.action_fingerprint, OLD.policy, OLD.approval_scope, OLD.required_assurance,
          OLD.requester_principal_id, OLD.requester_session_id, OLD.reason, OLD.is_emergency, OLD.requested_at, OLD.expires_at)
        THEN RAISE EXCEPTION 'Protected approval payload immutable' USING ERRCODE='55000'; END IF;
        IF NOT ((OLD.status='REQUESTED' AND NEW.status IN ('APPROVED','REJECTED','CANCELLED','EXPIRED')) OR
                (OLD.status='APPROVED' AND NEW.status IN ('CONSUMED','EXPIRED'))) THEN
          RAISE EXCEPTION 'Protected approval transition invalid' USING ERRCODE='55000';
        END IF;
        IF OLD.status='APPROVED' AND
          (NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approver_session_id IS DISTINCT FROM OLD.approver_session_id) THEN
          RAISE EXCEPTION 'Protected checker identity immutable' USING ERRCODE='55000';
        END IF;
        IF (OLD.status='REQUESTED' AND NEW.status <> 'APPROVED' AND
            (NEW.approved_by IS NOT NULL OR NEW.approver_session_id IS NOT NULL OR NEW.consumed_at IS NOT NULL)) OR
           (NEW.status='APPROVED' AND NEW.consumed_at IS NOT NULL) OR
           (NEW.status='CONSUMED' AND NEW.consumed_at IS NULL) THEN
          RAISE EXCEPTION 'Protected approval state inconsistent' USING ERRCODE='55000';
        END IF;
        IF NEW.status IN ('APPROVED','CONSUMED') THEN
          SELECT * INTO d FROM protected_authority.checker_decisions WHERE approval_id=NEW.id;
          IF NOT FOUND OR d.decision <> 'APPROVED' OR d.assurance_level <> 'MFA'
             OR NEW.expires_at <= clock_timestamp() OR d.expires_at > NEW.expires_at
             OR d.checker_principal_id = NEW.requester_principal_id
             OR d.checker_principal_id IS DISTINCT FROM NEW.approved_by
             OR d.checker_session_id IS DISTINCT FROM NEW.approver_session_id
             OR d.action_type IS DISTINCT FROM NEW.action_type
             OR d.action_fingerprint IS DISTINCT FROM NEW.action_fingerprint
             OR d.payload_digest IS DISTINCT FROM protected_authority.approval_payload_digest(NEW.id)
             OR d.expires_at <= clock_timestamp()
          THEN RAISE EXCEPTION 'Protected approval lacks independent decision' USING ERRCODE='55000'; END IF;
        END IF;
        IF NEW.status = 'CONSUMED' THEN
          SELECT * INTO c FROM protected_authority.approval_consumptions WHERE approval_id=NEW.id;
          IF NOT FOUND OR c.payload_digest IS DISTINCT FROM protected_authority.approval_payload_digest(NEW.id)
          THEN RAISE EXCEPTION 'Protected approval lacks matching consumption' USING ERRCODE='55000'; END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(
      `ALTER FUNCTION protected_authority.customer_identity_approval_guard() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.customer_identity_approval_guard() FROM PUBLIC`,
    );
    await q.query(`CREATE TRIGGER customer_identity_approval_guard BEFORE INSERT OR UPDATE ON public.privileged_action_approvals
      FOR EACH ROW EXECUTE FUNCTION protected_authority.customer_identity_approval_guard()`);
    // Grant insertion independently checks the consumed, digest-bound approval and the exact
    // requested principal, reason and validity. A matching ID or caller-supplied names alone
    // is never enough. No application workflow is exposed by this migration.
    await q.query(`CREATE FUNCTION protected_authority.customer_identity_grant_guard()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,protected_authority AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM public.privileged_action_approvals a
          JOIN protected_authority.checker_decisions d ON d.approval_id=a.id
          JOIN protected_authority.approval_consumptions c ON c.approval_id=a.id
          WHERE a.id=NEW.approval_id AND a.action_type='CUSTOMER_IDENTITY_GLOBAL_GRANT'
            AND a.resource_type='WORKFORCE_PRINCIPAL' AND a.resource_id=NEW.principal_id
            AND a.customer_id IS NULL AND a.status='CONSUMED' AND a.required_assurance='MFA'
            AND a.requester_session_id IS NOT NULL AND NOT a.is_emergency AND a.expires_at>clock_timestamp()
            AND a.requester_principal_id=NEW.maker_principal_id AND a.approved_by=NEW.checker_principal_id
            AND a.requester_principal_id<>a.approved_by AND a.reason=NEW.reason
            AND a.policy #>> '{requestDetails,validFrom}' IS NOT NULL
            AND (a.policy #>> '{requestDetails,validFrom}')::timestamptz=NEW.valid_from
            AND a.policy #>> '{requestDetails,expiresAt}' IS NOT NULL
            AND (a.policy #>> '{requestDetails,expiresAt}')::timestamptz=NEW.expires_at
            AND d.decision='APPROVED' AND d.assurance_level='MFA' AND d.expires_at>clock_timestamp()
            AND d.checker_principal_id=a.approved_by AND d.checker_session_id=a.approver_session_id
            AND d.action_type=a.action_type AND d.action_fingerprint=a.action_fingerprint
            AND d.payload_digest=protected_authority.approval_payload_digest(a.id)
            AND c.payload_digest=d.payload_digest
        ) THEN RAISE EXCEPTION 'Global identity grant lacks matching protected approval' USING ERRCODE='55000'; END IF;
        RETURN NEW;
      END $$`);
    await q.query(
      `ALTER FUNCTION protected_authority.customer_identity_grant_guard() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.customer_identity_grant_guard() FROM PUBLIC`,
    );
    await q.query(`CREATE TRIGGER customer_identity_grant_guard BEFORE INSERT ON protected_authority.customer_identity_global_assignments
      FOR EACH ROW EXECUTE FUNCTION protected_authority.customer_identity_grant_guard()`);
    // This constraint is only defense in depth. It does not validate an approval or make the
    // storage into a usable grant path. A fresh, separately approved row is needed for renewal.
    await q.query(`CREATE FUNCTION protected_authority.customer_identity_global_immutable()
      RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, protected_authority AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Global identity assignments cannot be deleted' USING ERRCODE='55000';
        END IF;
        IF TG_OP = 'INSERT' THEN
          IF NEW.revoked_at IS NOT NULL THEN
            RAISE EXCEPTION 'New global identity assignments must not be revoked' USING ERRCODE='55000';
          END IF;
          RETURN NEW;
        END IF;
        IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
          ROW(NEW.id, NEW.principal_id, NEW.reason, NEW.maker_principal_id,
              NEW.checker_principal_id, NEW.approval_id, NEW.valid_from, NEW.expires_at, NEW.created_at)
          IS DISTINCT FROM
          ROW(OLD.id, OLD.principal_id, OLD.reason, OLD.maker_principal_id,
              OLD.checker_principal_id, OLD.approval_id, OLD.valid_from, OLD.expires_at, OLD.created_at)
        THEN
          RAISE EXCEPTION 'Global identity assignments are immutable except for one-way revocation' USING ERRCODE='55000';
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(
      `ALTER FUNCTION protected_authority.customer_identity_global_immutable() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.customer_identity_global_immutable() FROM PUBLIC`,
    );
    await q.query(`CREATE TRIGGER customer_identity_global_immutable
      BEFORE INSERT OR UPDATE OR DELETE ON protected_authority.customer_identity_global_assignments
      FOR EACH ROW EXECUTE FUNCTION protected_authority.customer_identity_global_immutable()`);
    // Transactional storage history contains no reason text or credential material. A hash
    // allows later comparison to the protected assignment without placing free text in history.
    // This is not a substitute for protected approval lifecycle and issuance audit history.
    await q.query(`CREATE TABLE protected_authority.customer_identity_global_history (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      assignment_id uuid NOT NULL REFERENCES protected_authority.customer_identity_global_assignments(id) ON DELETE RESTRICT,
      action varchar(16) NOT NULL CHECK (action IN ('GRANTED', 'REVOKED')),
      actor varchar(160) NOT NULL,
      approval_id uuid NOT NULL,
      subject_principal_id varchar(160) NOT NULL,
      maker_principal_id varchar(160) NOT NULL,
      checker_principal_id varchar(160) NOT NULL,
      valid_from timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      reason_digest varchar(64) NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (assignment_id, action)
    )`);
    await q.query(
      `ALTER TABLE protected_authority.customer_identity_global_history OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON protected_authority.customer_identity_global_history FROM PUBLIC, monienaija_runtime`,
    );
    await q.query(`CREATE TRIGGER customer_identity_global_history_immutable
      BEFORE UPDATE OR DELETE ON protected_authority.customer_identity_global_history
      FOR EACH ROW EXECUTE FUNCTION protected_authority.protected_evidence_immutable()`);
    await q.query(`CREATE FUNCTION protected_authority.record_customer_identity_global_history()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, protected_authority AS $$
      BEGIN
        INSERT INTO protected_authority.customer_identity_global_history
          (assignment_id, action, actor, approval_id, subject_principal_id, maker_principal_id,
           checker_principal_id, valid_from, expires_at, reason_digest)
        VALUES (NEW.id, CASE WHEN TG_OP = 'INSERT' THEN 'GRANTED' ELSE 'REVOKED' END,
          CASE WHEN TG_OP = 'INSERT' THEN NEW.checker_principal_id ELSE NEW.revoked_by END,
          NEW.approval_id, NEW.principal_id, NEW.maker_principal_id, NEW.checker_principal_id,
          NEW.valid_from, NEW.expires_at,
          encode(sha256(convert_to(CASE WHEN TG_OP = 'INSERT' THEN NEW.reason ELSE NEW.revocation_reason END, 'UTF8')), 'hex'));
        RETURN NEW;
      END $$`);
    await q.query(
      `ALTER FUNCTION protected_authority.record_customer_identity_global_history() OWNER TO monienaija_authority_core`,
    );
    await q.query(
      `REVOKE ALL ON FUNCTION protected_authority.record_customer_identity_global_history() FROM PUBLIC`,
    );
    await q.query(`CREATE TRIGGER customer_identity_global_record_history
      AFTER INSERT OR UPDATE ON protected_authority.customer_identity_global_assignments
      FOR EACH ROW EXECUTE FUNCTION protected_authority.record_customer_identity_global_history()`);
  }

  down(): Promise<void> {
    return Promise.reject(
      new Error('Refusing to remove protected customer identity authority boundary'),
    );
  }
}
