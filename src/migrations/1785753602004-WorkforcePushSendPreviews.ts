import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 (expansion) — workforce push send previews, for the AGENT and STAFF audiences.
 *
 * Mirrors `customer_notification_send_previews` in shape and intent (no blind send; the destination
 * and its eligibility are re-resolved at confirm), and adds the two things the workforce audiences
 * need that the customer surface did not:
 *
 *  1. `authorized_institution_id` — the SPECIFIC institution in which the sender's authority was
 *     established when the preview was created. A staff recipient may hold several ACTIVE
 *     assignments; the send is scoped to the one that was authorized and persisted here, so a later
 *     confirm can never silently switch to a different intersecting institution.
 *
 *  2. `sender_functions` — the exact function codes the sender held at preview time, so revocation
 *     of a function between preview and confirm is detectable rather than assumed.
 *
 * Both are compared again inside the confirm transaction. The table is a record of an authorization
 * decision, not a substitute for re-checking it.
 */
export class WorkforcePushSendPreviews1785753602004 implements MigrationInterface {
  name = 'WorkforcePushSendPreviews1785753602004';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE workforce_push_send_previews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        audience varchar(8) NOT NULL,
        sender_principal_id varchar(160) NOT NULL,
        sender_functions jsonb NOT NULL DEFAULT '[]'::jsonb,
        authorized_institution_id uuid REFERENCES financial_institutions(id) ON DELETE RESTRICT,
        recipient_type varchar(8) NOT NULL,
        recipient_id varchar(160) NOT NULL,
        -- Set only for AGENT: the institution the agent resolved to at preview time.
        recipient_institution_id uuid REFERENCES financial_institutions(id) ON DELETE RESTRICT,
        -- The exact destination resolved at preview time, so a change is detected rather than sent.
        destination varchar(4096) NOT NULL,
        destination_masked varchar(32) NOT NULL,
        app_scope varchar(20) NOT NULL,
        push_registration_id uuid REFERENCES push_device_tokens(id) ON DELETE RESTRICT,
        message varchar(1000) NOT NULL,
        expires_at timestamptz NOT NULL,
        consumed_at timestamptz,
        delivery_id uuid UNIQUE REFERENCES notification_deliveries(id) ON DELETE RESTRICT,
        privacy_redacted_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_workforce_preview_audience CHECK (audience IN ('AGENT','STAFF')),
        CONSTRAINT chk_workforce_preview_recipient_type CHECK (recipient_type IN ('AGENT','STAFF')),
        CONSTRAINT chk_workforce_preview_scope CHECK (app_scope IN ('AGENT_ANDROID','STAFF_WEB')),
        CONSTRAINT chk_workforce_preview_audience_matches
          CHECK (audience = recipient_type),
        -- A staff recipient's authorized institution is the persisted context; an agent recipient
        -- has both sides resolved.
        CONSTRAINT chk_workforce_preview_institution_present
          CHECK (authorized_institution_id IS NOT NULL),
        CONSTRAINT chk_workforce_preview_agent_institution
          CHECK ((audience = 'AGENT' AND recipient_institution_id IS NOT NULL)
              OR (audience = 'STAFF' AND recipient_institution_id IS NULL)),
        CONSTRAINT chk_workforce_preview_consumed CHECK ((consumed_at IS NULL) = (delivery_id IS NULL)),
        CONSTRAINT chk_workforce_preview_sender CHECK (length(btrim(sender_principal_id)) BETWEEN 1 AND 160),
        CONSTRAINT chk_workforce_preview_recipient CHECK (length(btrim(recipient_id)) BETWEEN 1 AND 160),
        CONSTRAINT chk_workforce_preview_message CHECK (length(btrim(message)) BETWEEN 1 AND 1000),
        CONSTRAINT chk_workforce_preview_masked CHECK (length(btrim(destination_masked)) BETWEEN 1 AND 32)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_workforce_push_previews_sender
        ON workforce_push_send_previews (sender_principal_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_workforce_push_previews_expiry
        ON workforce_push_send_previews (expires_at) WHERE delivery_id IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE workforce_push_send_attributions (
        delivery_id uuid PRIMARY KEY REFERENCES notification_deliveries(id) ON DELETE RESTRICT,
        preview_id uuid NOT NULL UNIQUE REFERENCES workforce_push_send_previews(id) ON DELETE RESTRICT,
        sender_principal_id varchar(160) NOT NULL,
        authorized_institution_id uuid NOT NULL REFERENCES financial_institutions(id) ON DELETE RESTRICT,
        outcome varchar(32) CHECK (outcome IN (
          'PENDING', 'SIMULATED', 'PROVIDER_ACCEPTED', 'FAILED', 'SKIPPED', 'UNKNOWN', 'DEAD'
        )),
        outcome_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_workforce_attribution_sender CHECK (length(btrim(sender_principal_id)) BETWEEN 1 AND 160),
        -- PENDING is a real recorded state with no timestamp yet; the timestamp is set only when a
        -- terminal outcome is written. Coupling the two (as the customer attribution table does)
        -- would make 'recorded, not yet dispatched' unrepresentable.
        CONSTRAINT chk_workforce_attribution_outcome CHECK (outcome_at IS NULL OR outcome IS NOT NULL)
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const sent = (await queryRunner.query(
      `SELECT COUNT(*)::text AS count FROM workforce_push_send_previews WHERE delivery_id IS NOT NULL`,
    )) as Array<{ count: string }>;
    if (Number(sent[0]?.count ?? '0') > 0) {
      throw new Error(
        'Refusing to drop workforce push previews: deliveries were attributed to them. ' +
          'Rolling back would destroy the record of who was authorized to send what.',
      );
    }
    await queryRunner.query(`DROP TABLE workforce_push_send_attributions`);
    await queryRunner.query(`DROP TABLE workforce_push_send_previews`);
  }
}
