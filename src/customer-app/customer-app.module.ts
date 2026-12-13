import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Customer } from '../customer/customer.entity';
import { CustomerProfile } from '../customer/customer-profile.entity';
import { CustomerContactMethod } from '../customer/customer-contact-method.entity';
import { WalletAccount } from '../wallet/wallet-account.entity';
import { Transfer } from '../transfer/transfer.entity';
import { CustomerAppController } from './customer-app.controller';
import { CustomerBeneficiaryMeController } from './customer-beneficiary-me.controller';
import { CustomerModule } from '../customer/customer.module';
import { WalletModule } from '../wallet/wallet.module';
import { TransferModule } from '../transfer/transfer.module';
import { CustomerAuthenticationModule } from '../customer-authentication/customer-authentication.module';
import { AgentModule } from '../agent/agent.module';
import { OperationsModule } from '../operations/operations.module';
import { CustomerBeneficiaryModule } from '../customer-beneficiary/customer-beneficiary.module';
import { CustomerTransactionHistoryService } from './customer-transaction-history.service';
import { CustomerKycController } from './customer-kyc.controller';
import { CustomerKycViewService } from './customer-kyc-view.service';
import { LimitCatalogModule } from '../limit-catalog/limit-catalog.module';
import { KycTierModule } from '../kyc-verification/kyc-tier.module';
import { PushTokenModule } from '../notification/push-token.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Customer,
      CustomerProfile,
      CustomerContactMethod,
      WalletAccount,
      Transfer,
    ]),
    CustomerModule,
    WalletModule,
    TransferModule,
    CustomerAuthenticationModule,
    AgentModule,
    OperationsModule,
    CustomerBeneficiaryModule,
    LimitCatalogModule,
    KycTierModule,
    // ARENA 22 — logout retires this customer's push destinations (PushDeviceTokenService).
    PushTokenModule,
  ],
  controllers: [CustomerAppController, CustomerBeneficiaryMeController, CustomerKycController],
  providers: [CustomerTransactionHistoryService, CustomerKycViewService],
})
export class CustomerAppModule {}
