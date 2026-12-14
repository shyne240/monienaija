import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthorizationModule } from '../authorization/authorization.module';
import { OperationsModule } from '../operations/operations.module';
import {
  NOTIFICATION_EMAIL_PROVIDER_TOKEN,
  NOTIFICATION_EMAIL_TEMPLATE_TOKEN,
  NOTIFICATION_PROVIDER_TOKEN,
} from './notification.constants';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';
import { NotificationReceiptService } from './notification-receipt.service';
import { NotificationDelivery } from './notification-delivery.entity';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { CodeNotificationEmailTemplateService } from './notification-email-template.service';
import { NotificationOperationsService } from '../admin/notification-operations.service';
import { NotificationInboxController } from './notification-inbox.controller';
import { NotificationInboxService } from './notification-inbox.service';
import { NotificationProviderConfigController } from './notification-provider-config.controller';
import {
  ConfigurableEmailNotificationProvider,
  ConfigurableSmsNotificationProvider,
  NOTIFICATION_PROVIDER_HTTP_FETCH_TOKEN,
  NotificationProviderConfigService,
} from './notification-provider-config.service';
import { NotificationRegistryController } from './notification-registry.controller';
import { NotificationRegistryService } from './notification-registry.service';
import { NotificationSecretEncryptionService } from './notification-secret-encryption.service';
import { NotificationTemplateService } from './notification-template.service';
import { StaffCustomerNotificationService } from './staff-customer-notification.service';
import { NotificationWorkerService } from './notification-worker.service';
import { NormalizingSmsNotificationProvider } from './normalizing-sms-notification-provider';
import { PushTokenModule } from './push-token.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([NotificationDelivery]),
    forwardRef(() => AuthorizationModule),
    // ARENA 22: CustomerAppModule (logout) and NotificationModule import each other — the
    // token service must be injectable from both without a duplicate instance.
    forwardRef(() => OperationsModule),
    // ARENA 22 — device-token lifecycle (also injected by the logout path).
    PushTokenModule,
  ],
  controllers: [
    NotificationInboxController,
    NotificationRegistryController,
    NotificationProviderConfigController,
  ],
  providers: [
    {
      provide: NOTIFICATION_PROVIDER_HTTP_FETCH_TOKEN,
      useValue: undefined,
    },
    NotificationSecretEncryptionService,
    NotificationProviderConfigService,
    NotificationReceiptService,
    ConfigurableSmsNotificationProvider,
    NormalizingSmsNotificationProvider,
    ConfigurableEmailNotificationProvider,
    {
      provide: NOTIFICATION_PROVIDER_TOKEN,
      useExisting: NormalizingSmsNotificationProvider,
    },
    {
      provide: NOTIFICATION_EMAIL_PROVIDER_TOKEN,
      useExisting: ConfigurableEmailNotificationProvider,
    },
    CodeNotificationEmailTemplateService,
    {
      provide: NOTIFICATION_EMAIL_TEMPLATE_TOKEN,
      useExisting: CodeNotificationEmailTemplateService,
    },
    NotificationChannelResolverService,
    NotificationReceiptService,
    NotificationTemplateService,
    NotificationDispatcherService,
    StaffCustomerNotificationService,
    NotificationInboxService,
    NotificationWorkerService,
    NotificationRegistryService,
    /*
     * V1-ADMIN-DASHBOARD-DRILLDOWN (ARENA 6): the delivery-exception dashboard card is a projection
     * of this service, so it is provided here (where its own collaborators already live) and
     * exported for the dashboard module. `AdminNotificationController`/`NotificationOperationsController`
     * keep resolving it through this module — one provider, one source of delivery aggregates.
     */
    NotificationOperationsService,
  ],
  exports: [
    PushTokenModule,
    NotificationChannelResolverService,
    NotificationTemplateService,
    NotificationDispatcherService,
    StaffCustomerNotificationService,
    NotificationInboxService,
    NotificationWorkerService,
    NotificationRegistryService,
    NotificationSecretEncryptionService,
    NotificationProviderConfigService,
    NotificationOperationsService,
    NOTIFICATION_PROVIDER_TOKEN,
    NOTIFICATION_EMAIL_PROVIDER_TOKEN,
    NOTIFICATION_EMAIL_TEMPLATE_TOKEN,
  ],
})
export class NotificationModule {}
