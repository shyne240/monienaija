import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ScheduledTransferService } from './scheduled-transfer.service';

/** Checks once a minute for payments that are due. Off unless the environment switches it on. */
@Injectable()
export class ScheduledTransferWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScheduledTransferWorker.name);
  private timer?: NodeJS.Timeout;
  private busy: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly schedules: ScheduledTransferService,
  ) {}

  onModuleInit(): void {
    if (this.config.get<boolean>('SCHEDULED_TRANSFER_WORKER_ENABLED') !== true) return;
    const every = this.config.get<number>('SCHEDULED_TRANSFER_WORKER_POLL_INTERVAL_MS') ?? 60_000;
    this.timer = setInterval(() => this.check(), every);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.busy;
  }

  private check(): void {
    if (this.busy) return;
    this.busy = this.schedules
      .payDue()
      .then((result) => {
        if (result.sent || result.failed)
          this.logger.log({ event: 'scheduled_transfers_paid', ...result });
      })
      .catch((error: unknown) =>
        this.logger.error({
          event: 'scheduled_transfer_check_failed',
          error: error instanceof Error ? error.name : 'unknown',
        }),
      )
      .finally(() => {
        this.busy = null;
      });
  }
}
