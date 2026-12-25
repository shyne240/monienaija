import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../authorization/authorization.module';
import { OperationsModule } from '../operations/operations.module';
import { SecuritySettingsController } from './security-settings.controller';

@Module({
  imports: [AuthorizationModule, OperationsModule],
  controllers: [SecuritySettingsController],
})
export class SecuritySettingsModule {}
