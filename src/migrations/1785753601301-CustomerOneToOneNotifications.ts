import type { MigrationInterface, QueryRunner } from 'typeorm';

import { seedNotificationDefaultsV3 } from '../notification/notification-defaults-v3';

/** Customer 360 one-to-one notification previews and immutable sender attribution. */
export class CustomerOneToOneNotifications1785753601301 implements MigrationInterface {
  name = 'CustomerOneToOneNotifications1785753601301';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE notification_deliveries
      ADD COLUMN provider_config_version integer,
      ADD COLUMN simulated_delivery boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT chk_notification_delivery_provider_config_version
        CHECK (provider_config_version IS NULL OR provider_config_version >= 0)`);

    await queryRunner.query(`CREATE TABLE customer_notification_send_previews (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      contact_method_id uuid NOT NULL REFERENCES customer_contact_methods(id) ON DELETE RESTRICT,
      sender_principal_id varchar(160) NOT NULL,
      channel varchar(20) NOT NULL DEFAULT 'SMS' CHECK (channel = 'SMS'),
      destination varchar(320) NOT NULL CHECK (length(btrim(destination)) BETWEEN 1 AND 320),
      destination_masked varchar(32) NOT NULL,
      provider_name varchar(40) NOT NULL CHECK (provider_name IN ('console', 'robase')),
      provider_config_version integer NOT NULL CHECK (provider_config_version >= 0),
      simulated_delivery boolean NOT NULL,
      message varchar(1000) NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 1000),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      delivery_id uuid UNIQUE REFERENCES notification_deliveries(id) ON DELETE RESTRICT,
      privacy_redacted_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((consumed_at IS NULL) = (delivery_id IS NULL)),
      CHECK (length(btrim(sender_principal_id)) BETWEEN 1 AND 160),
      CHECK (length(btrim(destination_masked)) BETWEEN 1 AND 32)
    )`);
    await queryRunner.query(`CREATE INDEX idx_customer_notification_previews_customer
      ON customer_notification_send_previews (customer_id, created_at DESC)`);
    await queryRunner.query(`CREATE INDEX idx_customer_notification_previews_expiry
      ON customer_notification_send_previews (expires_at) WHERE delivery_id IS NULL`);

    await queryRunner.query(`CREATE TABLE customer_notification_send_attributions (
      delivery_id uuid PRIMARY KEY REFERENCES notification_deliveries(id) ON DELETE RESTRICT,
      preview_id uuid NOT NULL UNIQUE REFERENCES customer_notification_send_previews(id) ON DELETE RESTRICT,
      customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      sender_principal_id varchar(160) NOT NULL,
      outcome varchar(32) CHECK (outcome IN (
        'PENDING', 'SIMULATED', 'PROVIDER_ACCEPTED', 'FAILED', 'SKIPPED', 'UNKNOWN', 'DEAD'
      )),
      outcome_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (length(btrim(sender_principal_id)) BETWEEN 1 AND 160),
      CHECK ((outcome IS NULL) = (outcome_at IS NULL))
    )`);
    await queryRunner.query(`CREATE INDEX idx_customer_notification_attributions_customer
      ON customer_notification_send_attributions (customer_id, created_at DESC)`);

    await queryRunner.query(`CREATE OR REPLACE FUNCTION guard_customer_notification_attribution()
      RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'customer notification sender attribution is immutable';
        END IF;
        IF NEW.delivery_id IS DISTINCT FROM OLD.delivery_id
          OR NEW.preview_id IS DISTINCT FROM OLD.preview_id
          OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
          OR NEW.sender_principal_id IS DISTINCT FROM OLD.sender_principal_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'customer notification sender attribution is immutable';
        END IF;
        IF OLD.outcome IS NOT NULL OR NEW.outcome IS NULL OR NEW.outcome_at IS NULL THEN
          RAISE EXCEPTION 'notification outcome may be recorded only once';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`CREATE TRIGGER customer_notification_attribution_guard
      BEFORE UPDATE OR DELETE ON customer_notification_send_attributions
      FOR EACH ROW EXECUTE FUNCTION guard_customer_notification_attribution()`);

    await queryRunner.query(`CREATE OR REPLACE FUNCTION guard_customer_notification_preview()
      RETURNS trigger AS $$
      DECLARE
        consuming boolean;
        redacting boolean;
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.delivery_id IS NOT NULL OR OLD.expires_at > now() THEN
            RAISE EXCEPTION 'only expired, unused customer notification previews may be deleted';
          END IF;
          RETURN OLD;
        END IF;
        IF NEW.id IS DISTINCT FROM OLD.id
          OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
          OR NEW.contact_method_id IS DISTINCT FROM OLD.contact_method_id
          OR NEW.sender_principal_id IS DISTINCT FROM OLD.sender_principal_id
          OR NEW.channel IS DISTINCT FROM OLD.channel
          OR NEW.provider_name IS DISTINCT FROM OLD.provider_name
          OR NEW.provider_config_version IS DISTINCT FROM OLD.provider_config_version
          OR NEW.simulated_delivery IS DISTINCT FROM OLD.simulated_delivery
          OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'customer notification preview content is immutable';
        END IF;
        IF (NEW.delivery_id IS NULL) <> (NEW.consumed_at IS NULL) THEN
          RAISE EXCEPTION 'preview consumption requires a delivery and timestamp together';
        END IF;

        consuming := OLD.delivery_id IS NULL AND OLD.consumed_at IS NULL
          AND NEW.delivery_id IS NOT NULL AND NEW.consumed_at IS NOT NULL;
        redacting := OLD.privacy_redacted_at IS NULL AND NEW.privacy_redacted_at IS NOT NULL
          AND NEW.message = '[REDACTED_AFTER_ERASURE]'
          AND NEW.destination = '[REDACTED_AFTER_ERASURE]'
          AND NEW.destination_masked = '[REDACTED]';

        IF NEW.delivery_id IS DISTINCT FROM OLD.delivery_id
          OR NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
          IF NOT consuming
            OR NEW.privacy_redacted_at IS DISTINCT FROM OLD.privacy_redacted_at
            OR NEW.message <> '[REDACTED_AFTER_DELIVERY]'
            OR NEW.destination <> '[REDACTED_AFTER_DELIVERY]'
            OR NEW.destination_masked IS DISTINCT FROM OLD.destination_masked THEN
            RAISE EXCEPTION 'preview consumption requires one durable delivery and content redaction';
          END IF;
          RETURN NEW;
        END IF;

        IF NEW.privacy_redacted_at IS DISTINCT FROM OLD.privacy_redacted_at THEN
          IF NOT redacting THEN
            RAISE EXCEPTION 'preview privacy redaction is permitted only once';
          END IF;
          RETURN NEW;
        END IF;

        IF NEW.message IS DISTINCT FROM OLD.message
          OR NEW.destination IS DISTINCT FROM OLD.destination
          OR NEW.destination_masked IS DISTINCT FROM OLD.destination_masked THEN
          RAISE EXCEPTION 'customer notification preview content is immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`CREATE TRIGGER customer_notification_preview_guard
      BEFORE UPDATE OR DELETE ON customer_notification_send_previews
      FOR EACH ROW EXECUTE FUNCTION guard_customer_notification_preview()`);

    // New installations have already inserted these rows from the current 0103 registry seed;
    // existing installations receive the same insert-missing-only defaults here.
    await seedNotificationDefaultsV3(queryRunner);
  }

  down(): Promise<void> {
    return Promise.reject(
      new Error(
        'Refusing customer notification rollback; it would discard reviewed message previews and sender attribution.',
      ),
    );
  }
}
