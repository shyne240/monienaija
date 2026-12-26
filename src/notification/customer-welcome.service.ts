import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { NOTIFICATION_WELCOME_DEFAULT } from './notification-defaults-v4';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { CodeNotificationEmailTemplateService } from './notification-email-template.service';
import { NotificationProviderConfigService } from './notification-provider-config.service';
import { NotificationTemplateService } from './notification-template.service';

const EVENT = NOTIFICATION_WELCOME_DEFAULT.eventType;
const EVERY_MS = 30_000;

/**
 * Sends the welcome email once to each new customer who has an email address.
 *
 * It looks for new addresses instead of being called by each way of joining, so an account opened
 * in the app, one opened by staff and an address staff add later are all covered. An address given
 * up to seven days before email was switched on still gets its welcome.
 */
@Injectable()
export class CustomerWelcomeService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CustomerWelcomeService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly senders: NotificationProviderConfigService,
    private readonly templates: NotificationTemplateService,
    private readonly emails: CodeNotificationEmailTemplateService,
    private readonly dispatcher: NotificationDispatcherService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => {
      this.sendWaiting().catch(() =>
        this.logger.warn('Welcome emails could not be sent; they will be tried again.'),
      );
    }, EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Returns how many welcomes were handed to the email company. */
  async sendWaiting(limit = 20): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const { email } = await this.senders.getOverview();
      if (!email.enabled || email.provider === 'none' || email.misconfigurationCode) return 0;
      if (email.provider !== 'console' && !email.gates.configured) return 0;
      if (!(await this.templates.isEventEnabled(this.dataSource, EVENT, 'EMAIL'))) return 0;
      const waiting = await this.dataSource.query<Array<{ customer_id: string; address: string }>>(
        `SELECT DISTINCT ON (m.customer_id) m.customer_id, m.normalized_value AS address
           FROM customer_contact_methods m JOIN customers c ON c.id=m.customer_id
          WHERE m.type='EMAIL' AND m.deleted_at IS NULL AND c.deleted_at IS NULL
            AND c.status IN ('ACTIVE','PENDING_ACTIVATION')
            AND m.created_at > now() - interval '7 days'
            AND NOT EXISTS (SELECT 1 FROM notification_deliveries d
                 WHERE d.event_type='${EVENT}' AND d.recipient_type='CUSTOMER'
                   AND d.recipient_id=m.customer_id::text)
          ORDER BY m.customer_id, m.is_primary DESC, m.created_at LIMIT $1`,
        [limit],
      );
      if (!waiting.length) return 0;
      const mail = await this.emails.buildEmail(EVENT, {}, this.dataSource);
      let sent = 0;
      for (const row of waiting) {
        const saved = await this.dataSource.query<Array<{ id: string }>>(
          `INSERT INTO notification_deliveries
             (event_type,event_key,aggregate_type,aggregate_id,recipient_type,recipient_id,channel,
              destination,payload,message,rendered_subject,rendered_html,status,attempts,
              provider_config_version,created_at,updated_at)
           VALUES ('${EVENT}',$1,'CUSTOMER',$2::uuid,'CUSTOMER',($2::uuid)::text,'EMAIL',
              $3,'{}'::jsonb,$4,$5,$6,'PENDING',0,$7,now(),now())
           ON CONFLICT (event_key, recipient_id, channel) DO NOTHING RETURNING id`,
          [
            `customer-welcome:${row.customer_id}`,
            row.customer_id,
            row.address,
            mail.text,
            mail.subject,
            mail.html,
            email.version,
          ],
        );
        if (saved[0] && (await this.dispatcher.processExistingDelivery(saved[0].id)) === 'SENT')
          sent += 1;
      }
      return sent;
    } finally {
      this.busy = false;
    }
  }
}
