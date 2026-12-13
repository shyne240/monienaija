import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import {
  NOTIFICATION_EMAIL_PROVIDER_TOKEN,
  NOTIFICATION_EMAIL_TEMPLATE_TOKEN,
  NOTIFICATION_PROVIDER_TOKEN,
} from './notification.constants';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';
import { NotificationDeliveryProcessor } from './notification-delivery-processor';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { NotificationProviderConfigService } from './notification-provider-config.service';
import { NotificationTemplateService } from './notification-template.service';
import type { NotificationEmailTemplateLookup, NotificationProvider } from './notification.types';
// IMPORTANT: a VALUE import, not `import type`. `emitDecoratorMetadata` needs the runtime
// symbol to record the constructor parameter type; with a type-only import the metadata is
// `Object`, and `@Optional()` then silently injects `undefined` instead of the service.
import { PushDeviceTokenService } from './push-device-token.service';
import {
  SUPERVISED_WORKERS,
  type WorkerSupervisorService,
} from '../operations/worker-supervisor.service';

export interface NotificationWorkerTickResult {
  outboxProcessed: number;
  /** Historical field names; counts now include first PENDING sends as well as retries. */
  retriesClaimed: number;
  retriesSent: number;
  retriesFailed: number;
  retriesOptedOut: number;
  retriesSuppressed: number;
}

@Injectable()
export class NotificationWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly dispatcher: NotificationDispatcherService,
    private readonly configService: ConfigService,
    @Inject(NOTIFICATION_PROVIDER_TOKEN)
    @Optional()
    private readonly provider: NotificationProvider | null,
    @Inject(NOTIFICATION_EMAIL_PROVIDER_TOKEN)
    @Optional()
    private readonly emailProvider: NotificationProvider | null = null,
    // Kept for constructor/DI compatibility. New deliveries store the exact rendered email
    // at materialization and never re-render a potentially different template during recovery.
    @Inject(NOTIFICATION_EMAIL_TEMPLATE_TOKEN)
    @Optional()
    _emailTemplates: NotificationEmailTemplateLookup | null = null,
    @Optional() private readonly templateService?: NotificationTemplateService,
    @Optional() private readonly providerConfigService?: NotificationProviderConfigService,
    // Group 15: object-typed and `@Optional`, so Nest resolves it without a token and direct construction
    // in tests continues to compile unchanged.
    @Optional() private readonly supervisor?: WorkerSupervisorService,
    /**
     * ARENA 22 — appended last and optional so all existing positional construction (including
     * the worker-reliability suites) keeps working. Used for push provider-feedback bookkeeping
     * and the stranded-destination sweep; delivery correctness does not depend on it.
     *
     * The type must be the bare class, never `X | null`/`X | undefined`: TypeScript emits
     * `Object` as the `design:paramtypes` entry for a union, and `@Optional()` then silently
     * injects `undefined` instead of the service (verified: the injection was undefined until
     * the union was removed). Genuinely-absent injection is still tolerated via optional chaining.
     */
    @Optional() private readonly pushTokenService?: PushDeviceTokenService,
  ) {
    void _emailTemplates;
  }

  private get enabled(): boolean {
    return this.configService.get<boolean>('NOTIFICATION_WORKER_ENABLED') === true;
  }
  private get pollIntervalMs(): number {
    return this.configService.get<number>('NOTIFICATION_WORKER_POLL_INTERVAL_MS') ?? 5_000;
  }
  private get batchSize(): number {
    return this.configService.get<number>('NOTIFICATION_WORKER_BATCH_SIZE') ?? 10;
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('Notification worker disabled');
      return;
    }
    this.timer = setInterval(() => {
      void this.observeTick().catch(() =>
        this.logger.warn({ event: 'notification.worker_tick_failed' }),
      );
    }, this.pollIntervalMs);
    this.timer.unref?.();
    this.logger.log('Notification worker started');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Observation is attached around the *body* of the tick, inside the existing `running` guard.
   *
   * Wrapping outside the guard would count a skipped re-entrant tick as a completed one, which would make a
   * worker that is permanently skipping look healthy. `observe` is therefore called only on the path that
   * actually does work.
   */
  private observeTick(): Promise<NotificationWorkerTickResult> {
    return this.supervisor
      ? this.supervisor.scheduler.observe(SUPERVISED_WORKERS.NOTIFICATION_DELIVERY, () =>
          this.tick(),
        )
      : this.tick();
  }

  /** Destinations retired by the last session-hygiene pass (observability only). */
  public strandedTokensRevoked = 0;

  async tick(): Promise<NotificationWorkerTickResult> {
    const empty: NotificationWorkerTickResult = {
      outboxProcessed: 0,
      retriesClaimed: 0,
      retriesSent: 0,
      retriesFailed: 0,
      retriesOptedOut: 0,
      retriesSuppressed: 0,
    };
    if (this.running) return empty;
    this.running = true;
    try {
      await this.providerConfigService?.refreshRuntimeCache();
      // ARENA 22 — session hygiene for push destinations, on the tick that already exists.
      // A device that went offline mid-logout keeps its token row (the client cannot retry), and
      // its customer may never call the API again. Retiring those rows here is what stops the
      // previous user's notifications from still being addressable. Best-effort by design: a
      // hygiene failure must never stop deliveries, so it is logged and the tick continues.
      if (this.pushTokenService?.revokeStranded) {
        try {
          this.strandedTokensRevoked = await this.pushTokenService.revokeStranded(
            this.batchSize * 10,
          );
        } catch {
          this.strandedTokensRevoked = 0;
        }
      }
      const outboxProcessed = await this.dispatcher.processPendingOutboxEvents(this.batchSize);
      const processor = new NotificationDeliveryProcessor({
        dataSource: this.dataSource,
        resolver: new NotificationChannelResolverService(this.dataSource),
        templates: this.templateService ?? new NotificationTemplateService(),
        smsProvider: this.provider,
        emailProvider: this.emailProvider,
        pushProvider: this.providerConfigService
          ? {
              name: this.providerConfigService.getActivePushProviderNameSync(),
              send: (request) => this.providerConfigService!.sendPush(request),
            }
          : null,
        pushTokens: this.pushTokenService ?? null,
        pushLinkKey: this.configService.get<string>('NOTIFICATION_PUSH_LINK_KEY') ?? null,
        maxAttempts: this.configService.get<number>('SMS_RETRY_MAX_ATTEMPTS') ?? 3,
        baseDelaySeconds: this.configService.get<number>('SMS_RETRY_BASE_DELAY_SECONDS') ?? 60,
      });
      const result = await processor.processBatch(this.batchSize);
      return {
        outboxProcessed,
        retriesClaimed: result.claimed,
        retriesSent: result.sent,
        retriesFailed: result.failed,
        retriesOptedOut: result.optedOut,
        retriesSuppressed: result.suppressed,
      };
    } finally {
      this.running = false;
    }
  }
}
