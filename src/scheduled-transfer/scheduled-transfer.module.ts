import { Module } from '@nestjs/common';

import { AgentModule } from '../agent/agent.module';
import { CustomerAuthenticationModule } from '../customer-authentication/customer-authentication.module';
import { CustomerModule } from '../customer/customer.module';
import { OperationsModule } from '../operations/operations.module';
import { TransferModule } from '../transfer/transfer.module';
import { ScheduledTransferController } from './scheduled-transfer.controller';
import { ScheduledTransferService } from './scheduled-transfer.service';
import { ScheduledTransferWorker } from './scheduled-transfer.worker';

@Module({
  imports: [
    AgentModule,
    CustomerAuthenticationModule,
    CustomerModule,
    OperationsModule,
    TransferModule,
  ],
  controllers: [ScheduledTransferController],
  providers: [ScheduledTransferService, ScheduledTransferWorker],
  exports: [ScheduledTransferService],
})
export class ScheduledTransferModule {}
