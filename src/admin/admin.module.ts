import { TransactionHistoryController } from './transaction-history.controller';
import {
  MAX_EXPORT_ROWS,
  TRANSACTION_HISTORY_EXPORT_LIMITS,
  TransactionHistoryExportService,
} from './transaction-history-export.service';
import { WalletStatementService } from './wallet-statement/wallet-statement.service';
import { CustomerStatementController } from './wallet-statement/customer-statement.controller';
import { WalletStatementRenderService } from './wallet-statement/wallet-statement-render.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Agent } from '../agent/agent.entity';
import { Customer } from '../customer/customer.entity';
import { Aggregator } from '../aggregator/aggregator.entity';
import { WalletAccount } from '../wallet/wallet-account.entity';
import { AdminAgentController } from './admin-agent.controller';
import { AdminCustomerController } from './admin-customer.controller';
import { AdminCustomerNotificationController } from './admin-customer-notification.controller';
import { AdminAggregatorController } from './admin-aggregator.controller';
import { AdminAgentLifecycleController } from './admin-agent-lifecycle.controller';
import { AdminNotificationController } from './admin-notification.controller';
import { AdminNotificationProviderController } from './admin-notification-provider.controller';
import { NotificationOperationsController } from './notification-operations.controller';
import { AdminAgentCredentialsController } from './admin-agent-credentials.controller';
import { AdminCustomerCredentialsController } from './admin-customer-credentials.controller';
import { AgentAuthenticationModule } from '../agent-authentication/agent-authentication.module';
import { CustomerAuthenticationModule } from '../customer-authentication/customer-authentication.module';
import { NotificationModule } from '../notification/notification.module';
import { OperationsModule } from '../operations/operations.module';
import { CustomerContactMethod } from '../customer/customer-contact-method.entity';
import { AgentModule } from '../agent/agent.module';
import { WalletModule } from '../wallet/wallet.module';
import { SupportModule } from '../support/support.module';
import { SupportAuthenticationModule } from '../support-authentication/support-authentication.module';
import { AdminSupportCredentialsController } from './admin-support-credentials.controller';
import { CustomerTransactionHistoryService } from '../customer-app/customer-transaction-history.service';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CustomerWalletModule } from '../customer-wallet/customer-wallet.module';
import { CustomerClassModule } from '../customer-class/customer-class.module';
import { FeeRulesModule } from '../fee-rules/fee-rules.module';
import { KycTierModule } from '../kyc-verification/kyc-tier.module';
import { InstitutionModule } from '../institution/institution.module';
import { LimitCatalogModule } from '../limit-catalog/limit-catalog.module';
import { ProductCatalogModule } from '../product-catalog/product-catalog.module';
import { LedgerModule } from '../ledger/ledger.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Agent, Customer, Aggregator, WalletAccount, CustomerContactMethod]),
    AgentModule,
    AgentAuthenticationModule,
    CustomerAuthenticationModule,
    NotificationModule,
    OperationsModule,
    WalletModule,
    SupportModule,
    SupportAuthenticationModule,
    // The registration-review read reuses the shared activation-readiness projection so the
    // administrator and the customer see the same outstanding requirements.
    CustomerWalletModule,
    CustomerClassModule,
    FeeRulesModule,
    KycTierModule,
    LimitCatalogModule,
    ProductCatalogModule,
    // The registration-review and effective-configuration reads are institution-scoped record
    // reads and delegate that decision to the single authoritative scope service. Without this
    // import the controller's `@Optional()` scope dependency resolves to nothing, the guard
    // silently returns, and every staff principal can read every enrolled customer.
    InstitutionModule,
    // V1-ADMIN-AUTHORIZATION-HARDENING-01: AdminAgentLifecycleController,
    // AdminAgentCredentialsController and AdminSupportCredentialsController now call
    // AuthorizationService.requireFunction() for catalogue-backed function checks.
    AuthorizationModule,
    // The statement reads balances through LedgerService and scope through the institution
    // workforce assignment service; InstitutionModule is already imported above for
    // registration-review scope.
    LedgerModule,
  ],
  controllers: [
    CustomerStatementController,
    TransactionHistoryController,
    AdminAgentController,
    AdminCustomerController,
    AdminCustomerNotificationController,
    AdminAggregatorController,
    AdminAgentLifecycleController,
    AdminAgentCredentialsController,
    AdminCustomerCredentialsController,
    AdminSupportCredentialsController,
    AdminNotificationController,
    AdminNotificationProviderController,
    NotificationOperationsController,
  ],
  // `NotificationOperationsService` is provided by NotificationModule (imported above, exported
  // since ARENA 6) and consumed here by NotificationOperationsController; a second provider would
  // give the delivery-log aggregates two instances with independent caches of nothing but confusion.
  //
  // `CustomerEffectiveConfigurationService` is deliberately NOT provided here: KycTierModule
  // (imported above) provides and exports it, so AdminCustomerController's registration-review read
  // and KycTierTransitionService's tier-default write share one instance instead of forking.
  providers: [
    CustomerTransactionHistoryService,
    // CSV export shares the history list's read path; it only serialises and audits.
    TransactionHistoryExportService,
    // Wallet statement: the ledger read and the scoped, audited PDF generation.
    WalletStatementService,
    WalletStatementRenderService,
    // The supported export ceiling. Above it the export is refused with an explanation, never
    // truncated; a deployment may override this provider from measured capacity.
    {
      provide: TRANSACTION_HISTORY_EXPORT_LIMITS,
      useValue: { maxRows: MAX_EXPORT_ROWS },
    },
  ],
})
export class AdminModule {}
