import { Module } from '@nestjs/common';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';
import { WorkforcePushSendController } from './workforce-push-send.controller';
import { WorkforcePushSendService } from './workforce-push-send.service';

/**
 * ARENA 22 — workforce push send surface. Its own module so the ungranted capability can be wired,
 * tested and reviewed without being part of the notification pipeline that actually sends.
 *
 * `WorkforcePushSendService` is constructed with BOTH policies ungranted; the controller supplies
 * that record. Wiring it into `AppModule` makes the route exist and refuse, which is exactly the
 * intended shipped state.
 */
@Module({
  controllers: [WorkforcePushSendController],
  providers: [
    InstitutionWorkforceScopeService,
    NotificationChannelResolverService,
    {
      provide: WorkforcePushSendService,
      useFactory: (
        dataSource: DataSource,
        resolver: NotificationChannelResolverService,
        scope: InstitutionWorkforceScopeService,
      ) =>
        new WorkforcePushSendService(dataSource, resolver, scope, {
          AGENT: {
            functionCode: null,
            // Platform-wide messaging is not granted by any existing capability.
            platformSendScope: null,
            allowedRoles: ['OPERATOR', 'PRIVILEGED'],
            allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          },
          STAFF: {
            functionCode: null,
            // Platform-wide messaging is not granted by any existing capability.
            platformSendScope: null,
            allowedRoles: ['PRIVILEGED'],
            allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          },
        }),
      inject: [
        getDataSourceToken(),
        NotificationChannelResolverService,
        InstitutionWorkforceScopeService,
      ],
    },
  ],
})
export class WorkforcePushSendModule {}
