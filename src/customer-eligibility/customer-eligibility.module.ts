import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthorizationModule } from '../authorization/authorization.module';
import { Customer } from '../customer/customer.entity';
import { CustomerOnboarding } from '../customer-onboarding/customer-onboarding.entity';
import { OperationsModule } from '../operations/operations.module';
import { KycTierModule } from '../kyc-verification/kyc-tier.module';
import { CustomerEligibility } from './customer-eligibility.entity';
import { CustomerEligibilityController } from './customer-eligibility.controller';
import { CustomerConfigurationRecoveryService } from './customer-configuration-recovery.service';
import { CustomerEligibilityService } from './customer-eligibility.service';
import { CustomerLimitProfile } from './customer-limit-profile.entity';
import { CustomerOperatingPermission } from './customer-operating-permission.entity';
import { CustomerProductEnrollment } from './customer-product-enrollment.entity';
import { CustomerRestriction } from './customer-restriction.entity';

@Module({
  imports: [
    AuthorizationModule,
    OperationsModule,
    // CustomerEffectiveConfigurationService is provided and exported by KycTierModule. It is the
    // same projection activation readiness and the KYC tier transition read, so the recovery
    // recheck cannot disagree with either about what "complete" means.
    KycTierModule,
    TypeOrmModule.forFeature([
      Customer,
      CustomerOnboarding,
      CustomerEligibility,
      CustomerLimitProfile,
      CustomerProductEnrollment,
      CustomerOperatingPermission,
      CustomerRestriction,
    ]),
  ],
  controllers: [CustomerEligibilityController],
  providers: [CustomerEligibilityService, CustomerConfigurationRecoveryService],
  exports: [CustomerEligibilityService, CustomerConfigurationRecoveryService],
})
export class CustomerEligibilityModule {}
