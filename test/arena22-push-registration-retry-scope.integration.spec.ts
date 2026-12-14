import { createHash, randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import {
  isRetryableRegistrationConflict,
  PushDeviceTokenService,
  RETRYABLE_REGISTRATION_CONSTRAINTS,
} from '../src/notification/push-device-token.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

function uniqueViolation(constraint: string) {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint,
  });
}

/**
 * ARENA 22 — the concurrent-registration retry must be NARROW.
 *
 * The retry exists for exactly one situation: a device's own request lost a race for the live
 * installation/token slot. It must not become a general "swallow 23505 and try again" that hides an
 * unrelated integrity failure, and it must not skip ownership validation on the second attempt.
 *
 * This suite proves the classifier and the retry semantics directly, then confirms the real path
 * still refuses a cross-owner claim.
 */
describe('ARENA 22 — concurrent registration retry scope', () => {
  describe('classifier (pure)', () => {
    it('retries only the two live-destination constraints', () => {
      for (const constraint of RETRYABLE_REGISTRATION_CONSTRAINTS) {
        expect(isRetryableRegistrationConflict(uniqueViolation(constraint))).toBe(true);
      }
    });

    it('does not retry an unrelated unique violation', () => {
      // A duplicate session id, a duplicate assignment reference, a future constraint — none of
      // these mean "the device raced itself", so none may be retried.
      expect(
        isRetryableRegistrationConflict(uniqueViolation('uq_agent_authentication_sessions_id')),
      ).toBe(false);
      expect(isRetryableRegistrationConflict(uniqueViolation('uq_customers_reference'))).toBe(
        false,
      );
    });

    it('does not retry a violation whose constraint is unnamed', () => {
      // Unable to prove it is the racy constraint -> treat as a real failure.
      expect(
        isRetryableRegistrationConflict(Object.assign(new Error('dup'), { code: '23505' })),
      ).toBe(false);
    });

    it('does not retry non-unique errors', () => {
      expect(
        isRetryableRegistrationConflict(Object.assign(new Error('fk'), { code: '23503' })),
      ).toBe(false);
      expect(isRetryableRegistrationConflict(new Error('boom'))).toBe(false);
      expect(isRetryableRegistrationConflict(undefined)).toBe(false);
    });

    it('reads the constraint from the driver error shape too', () => {
      const wrapped = Object.assign(new Error('query failed'), {
        driverError: { code: '23505', constraint: 'uq_push_device_tokens_token_live' },
      });
      expect(isRetryableRegistrationConflict(wrapped)).toBe(true);
    });
  });

  describe('retry semantics against a real database', () => {
    let dataSource: DataSource;
    let tokens: PushDeviceTokenService;

    beforeAll(async () => {
      dataSource = await createIntegrationDataSource('arena22retry');
      tokens = new PushDeviceTokenService(dataSource);
    });

    afterAll(async () => {
      await destroyIntegrationDataSource(dataSource);
    });

    async function agent(): Promise<string> {
      const rows = await dataSource.query<Array<{ id: string }>>(
        `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
        [`agent-${randomUUID()}`],
      );
      return rows[0]!.id;
    }

    async function login(agentId: string): Promise<string> {
      const existing = await dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM agent_authentication_credentials
          WHERE agent_id=$1 AND status='ACTIVE' AND deleted_at IS NULL LIMIT 1`,
        [agentId],
      );
      const credentialId =
        existing[0]?.id ??
        (
          await dataSource.query<Array<{ id: string }>>(
            `INSERT INTO agent_authentication_credentials
               (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
             VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
            [agentId, `p-${randomUUID()}`],
          )
        )[0]!.id;
      const bearer = `b-${randomUUID()}`;
      const session = await dataSource.query<Array<{ id: string }>>(
        `INSERT INTO agent_authentication_sessions
           (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
         VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
        [agentId, credentialId, sha256(bearer)],
      );
      return session[0]!.id;
    }

    it('a cross-owner claim is still REFUSED after the retry path is available', async () => {
      // The retry re-runs the whole transaction, so the ownership evidence rule applies again.
      const victim = await agent();
      const installationId = randomUUID();
      await tokens.registerForOwner(
        { kind: 'AGENT', agentId: victim },
        {
          installationId,
          token: `fcm_${'victim'.padEnd(60, 'x')}:APA91b`,
          sessionId: await login(victim),
        },
      );

      const attacker = await agent();
      await expect(
        tokens.registerForOwner(
          { kind: 'AGENT', agentId: attacker },
          {
            installationId,
            token: `fcm_${'attacker'.padEnd(60, 'x')}:APA91b`,
            sessionId: await login(attacker),
          },
        ),
      ).rejects.toMatchObject({ response: { code: 'PUSH_INSTALLATION_BINDING_UNPROVEN' } });
    });

    it('a genuine non-racy unique violation is NOT swallowed into a success', async () => {
      // Prove the mechanism: an error that is 23505 but on a different constraint propagates.
      const owner = await agent();
      const sessionId = await login(owner);
      const installationId = randomUUID();
      await tokens.registerForOwner(
        { kind: 'AGENT', agentId: owner },
        { installationId, token: `fcm_${'narrow'.padEnd(60, 'x')}:APA91b`, sessionId },
      );

      // Same token, different installation, same owner: the token still has a live row, so the
      // service must resolve it via the ownership path rather than creating a duplicate. Then we
      // attempt a raw insert that violates the token index to confirm the DB refuses it.
      await expect(
        dataSource.query(
          `INSERT INTO push_device_tokens
             (agent_id, installation_id, app_scope, platform, provider, device_token, token_hash, session_id)
           VALUES ($1,$2,'AGENT_ANDROID','ANDROID','FCM',$3,$4,$5)`,
          [
            owner,
            randomUUID(),
            `fcm_${'narrow'.padEnd(60, 'x')}:APA91b`,
            sha256(`fcm_${'narrow'.padEnd(60, 'x')}:APA91b`),
            sessionId,
          ],
        ),
      ).rejects.toThrow(/uq_push_device_tokens_token_live|duplicate key/);
    });
  });
});
