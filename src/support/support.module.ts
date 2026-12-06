import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthorizationModule } from '../authorization/authorization.module';
import { InstitutionModule } from '../institution/institution.module';
import { OperationsModule } from '../operations/operations.module';
import { SupportTicket } from './support-ticket.entity';
import { SupportTicketMessage } from './support-ticket-message.entity';
import { SupportService } from './support.service';
import { SupportCustomerController } from './support-customer.controller';
import { SupportAgentController } from './support-agent.controller';
import { SupportInternalController } from './support-internal.controller';
import { SupportAssigneeDirectoryService } from './support-assignees.service';

@Module({
  imports: [
    forwardRef(() => AuthorizationModule),
    forwardRef(() => InstitutionModule),
    OperationsModule,
    TypeOrmModule.forFeature([SupportTicket, SupportTicketMessage]),
  ],
  controllers: [SupportCustomerController, SupportAgentController, SupportInternalController],
  providers: [SupportService, SupportAssigneeDirectoryService],
  exports: [SupportService],
})
export class SupportModule {}
