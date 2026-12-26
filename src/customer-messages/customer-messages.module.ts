import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../authorization/authorization.module';
import { InstitutionModule } from '../institution/institution.module';
import { OperationsModule } from '../operations/operations.module';
import { CustomerMessagesController } from './customer-messages.controller';
import { CustomerMessagesService } from './customer-messages.service';

@Module({
  imports: [AuthorizationModule, InstitutionModule, OperationsModule],
  controllers: [CustomerMessagesController],
  providers: [CustomerMessagesService],
})
export class CustomerMessagesModule {}
