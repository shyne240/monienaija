import { Module } from '@nestjs/common';

import { AgentPushTokenController } from './agent-push-token.controller';
import { PushDeviceTokenService } from './push-device-token.service';
import { PushTokenController } from './push-token.controller';
import { StaffPushTokenController } from './staff-push-token.controller';

/**
 * ARENA 22 — push device-token lifecycle, in its own module so both the notification pipeline
 * (provider feedback -> token revocation) and the customer session/logout path can inject the
 * single service without creating a CustomerAppModule <-> NotificationModule cycle.
 *
 * Its only dependency is the application `DataSource`, which is global.
 */
@Module({
  controllers: [PushTokenController, AgentPushTokenController, StaffPushTokenController],
  providers: [PushDeviceTokenService],
  exports: [PushDeviceTokenService],
})
export class PushTokenModule {}
