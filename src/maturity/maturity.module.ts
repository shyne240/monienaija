import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthorizationModule } from '../authorization/authorization.module';
import { OperationsModule } from '../operations/operations.module';
import { ProductionModule } from '../production/production.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { GovernanceMetadata } from './governance-metadata.entity';
import { GovernanceService } from './governance.service';
import { MaturityController } from './maturity.controller';
import { MaturityService } from './maturity.service';
import { OperationalReportService } from './operational-report.service';
import { RetentionService } from './retention.service';

@Module({
  imports: [
    // ARENA 12 — `MaturityController` gates retention maintenance through
    // `AuthorizationService.requireFunction()`, the same audited catalogue check every other
    // privileged internal route uses. `AuthorizationModule` imports `forwardRef(OperationsModule)`
    // and this module imports `OperationsModule` directly, so the same forward reference is used
    // here to break the resulting cycle at module-resolution time.
    forwardRef(() => AuthorizationModule),
    forwardRef(() => OperationsModule),
    ProductionModule,
    ReconciliationModule,
    TypeOrmModule.forFeature([GovernanceMetadata]),
  ],
  controllers: [MaturityController],
  providers: [GovernanceService, MaturityService, OperationalReportService, RetentionService],
  exports: [GovernanceService, MaturityService, RetentionService],
})
export class MaturityModule {}
