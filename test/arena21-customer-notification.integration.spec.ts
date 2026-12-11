import { randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import { ConfigService } from '@nestjs/config';

import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import type { Environment } from '../src/config/environment';
import { AuditEvent } from '../src/operations/audit-event.entity';
import { AuditService } from '../src/operations/audit.service';
import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import { NotificationDispatcherService } from '../src/notification/notification-dispatcher.service';
import {
  ConfigurableSmsNotificationProvider,
  NotificationProviderConfigService,
} from '../src/notification/notification-provider-config.service';
import { NotificationSecretEncryptionService } from '../src/notification/notification-secret-encryption.service';
import { NotificationTemplateService } from '../src/notification/notification-template.service';
import { NormalizingSmsNotificationProvider } from '../src/notification/normalizing-sms-notification-provider';
import { StaffCustomerNotificationService } from '../src/notification/staff-customer-notification.service';
import { seedNotificationDefaultsV3 } from '../src/notification/notification-defaults-v3';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  firstRow,
  truncateAllTables,
} from './support/pg-harness';

const PRINCIPAL: AuthorizationPrincipal = {
  type: 'OPERATOR',
  principalId: 'workforce:arena21:synthetic-operations',
  roles: ['OPERATIONS'],
  scopes: ['notification.customer_send', 'notification.view_deliveries'],
  customerAccess: 'NONE',
};

/** Real PostgreSQL schema + delivery processor + provider-config service in console simulation mode. */
describe('Arena 21 Customer 360 one-to-one notifications', () => {
  let db: DataSource;
  let service: StaffCustomerNotificationService;
  let providerConfig: NotificationProviderConfigService;

  beforeAll(async () => {
    db = await createIntegrationDataSource('arena21notify');
  }, 180_000);

  afterAll(async () => {
    await destroyIntegrationDataSource(db);
  });

  beforeEach(async () => {
    await truncateAllTables(db);
    await seedNotificationDefaultsV3(db);
    const configuration = new ConfigService<Environment, true>({
      NODE_ENV: 'test',
      NOTIFICATION_SMS_PROVIDER: 'console',
      NOTIFICATION_WORKER_ENABLED: false,
    });
    providerConfig = new NotificationProviderConfigService(
      configuration,
      new NotificationSecretEncryptionService(configuration as unknown as ConfigService),
      db,
    );
    await providerConfig.onModuleInit();

    const resolver = new NotificationChannelResolverService(db);
    const templates = new NotificationTemplateService();
    const configuredSms = new ConfigurableSmsNotificationProvider(providerConfig);
    const smsProvider = new NormalizingSmsNotificationProvider(configuredSms);
    const dispatcher = new NotificationDispatcherService(
      db,
      resolver,
      templates,
      smsProvider,
      null,
      null,
      providerConfig,
      configuration as unknown as ConfigService,
    );
    service = new StaffCustomerNotificationService(
      db,
      resolver,
      templates,
      providerConfig,
      dispatcher,
      new AuditService(db.getRepository(AuditEvent)),
    );
  });

  async function syntheticCustomer(label: string): Promise<string> {
    const reference = `arena21-${label}-${randomUUID().slice(0, 8)}`;
    const rows: Array<{ id: string }> = await db.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1, 'INDIVIDUAL', 'ACTIVE', 'LEVEL_1', 'APPROVED') RETURNING id`,
      [reference],
    );
    const customerId = firstRow(rows, 'synthetic customer').id;
    await db.query(
      `INSERT INTO customer_preferences (customer_id, notification_sms_enabled)
       VALUES ($1, true)`,
      [customerId],
    );
    await db.query(
      `INSERT INTO customer_contact_methods
         (customer_id, type, value, normalized_value, is_primary, verified_at)
       VALUES ($1, 'PHONE', '+2348031234567', '+2348031234567', true, NOW())`,
      [customerId],
    );
    return customerId;
  }

  it('previews the exact message, sends once through the fenced processor, and records simulation honestly', async () => {
    const customerId = await syntheticCustomer('success');
    const message = 'Your requested service update is ready. Please sign in to MonieNaija.';

    const workspace = await service.workspace(customerId, PRINCIPAL);
    expect(workspace.canSend).toBe(true);
    expect(workspace.sms).toMatchObject({
      available: true,
      deliveryMode: 'SIMULATED',
      simulated: true,
    });
    expect(workspace.push.available).toBe(false);
    expect(workspace.inApp.available).toBe(false);
    expect(workspace.history.total).toBe(0);

    const preview = await service.createPreview(customerId, PRINCIPAL, message);
    expect(preview.message).toBe(message);
    expect(preview.destinationMasked).not.toContain('8031234567');
    expect(preview.simulated).toBe(true);

    const sendSms = jest.spyOn(providerConfig, 'sendSms');
    const sent = await service.confirmPreview(customerId, preview.previewId, PRINCIPAL);
    expect(sent).toMatchObject({
      customerId,
      channel: 'SMS',
      status: 'SENT',
      outcome: 'SIMULATED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
      alreadyConfirmed: false,
    });
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'SMS',
        destination: '+2348031234567',
        eventType: 'customer.staff_message',
        message,
        expectedProviderConfigVersion: 0,
      }),
    );

    const repeated = await service.confirmPreview(customerId, preview.previewId, PRINCIPAL);
    expect(repeated).toMatchObject({ deliveryId: sent.deliveryId, alreadyConfirmed: true });
    expect(sendSms).toHaveBeenCalledTimes(1);

    const deliveries: Array<{ id: string; message: string; simulated_delivery: boolean }> =
      await db.query(
        `SELECT id,message,simulated_delivery FROM notification_deliveries
          WHERE recipient_id=$1 AND event_type='customer.staff_message'`,
        [customerId],
      );
    expect(deliveries).toEqual([{ id: sent.deliveryId, message, simulated_delivery: true }]);
    const previews: Array<{ message: string; destination: string; delivery_id: string }> =
      await db.query(
        `SELECT message,destination,delivery_id FROM customer_notification_send_previews
          WHERE id=$1`,
        [preview.previewId],
      );
    expect(firstRow(previews, 'consumed preview')).toMatchObject({
      message: '[REDACTED_AFTER_DELIVERY]',
      destination: '[REDACTED_AFTER_DELIVERY]',
      delivery_id: sent.deliveryId,
    });

    const history = await service.workspace(customerId, PRINCIPAL);
    expect(history.history.data).toHaveLength(1);
    expect(history.history.data[0]).toMatchObject({
      deliveryId: sent.deliveryId,
      outcome: 'SIMULATED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
      message,
    });
  });

  it('records a simulated provider failure without mislabeling it as handset delivery', async () => {
    const customerId = await syntheticCustomer('failure');
    const preview = await service.createPreview(
      customerId,
      PRINCIPAL,
      'A synthetic test message that will fail safely.',
    );
    const sendSms = jest.spyOn(providerConfig, 'sendSms').mockResolvedValue({
      success: false,
      error: 'SIMULATED_TEST_FAILURE',
      failureDisposition: 'RETRYABLE',
    });

    const result = await service.confirmPreview(customerId, preview.previewId, PRINCIPAL);
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'FAILED',
      outcome: 'FAILED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
    });
    const history = await service.workspace(customerId, PRINCIPAL);
    expect(history.history.data[0]).toMatchObject({
      outcome: 'FAILED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
    });
  });

  it('rechecks consent at confirmation and creates no delivery after an opt-out', async () => {
    const customerId = await syntheticCustomer('optout');
    const preview = await service.createPreview(
      customerId,
      PRINCIPAL,
      'A synthetic message prepared before an opt-out.',
    );
    const sendSms = jest.spyOn(providerConfig, 'sendSms');
    await db.query(
      `UPDATE customer_preferences SET notification_sms_enabled=false WHERE customer_id=$1`,
      [customerId],
    );

    await expect(service.confirmPreview(customerId, preview.previewId, PRINCIPAL)).rejects.toThrow(
      /verified phone or SMS preference changed/i,
    );
    const deliveries: Array<{ count: string }> = await db.query(
      `SELECT count(*)::text AS count FROM notification_deliveries WHERE recipient_id=$1`,
      [customerId],
    );
    expect(firstRow(deliveries, 'delivery count').count).toBe('0');
    expect(sendSms).not.toHaveBeenCalled();
  });

  it('reports send permission separately from read permission', async () => {
    const customerId = await syntheticCustomer('permission');
    const readOnly = { ...PRINCIPAL, scopes: ['notification.view_deliveries'] };

    const workspace = await service.workspace(customerId, readOnly);
    expect(workspace.canSend).toBe(false);
    expect(workspace.sms.available).toBe(true);
  });
});
