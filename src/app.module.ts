import { APP_GUARD } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LoggerModule } from 'nestjs-pino';

import { AuthorizationModule } from './authorization/authorization.module';
import { RuntimeAccessGuard } from './authorization/runtime-access.guard';
import { createDatabaseOptions } from './config/database.config';
import { validateEnvironment } from './config/environment';
import { AgentModule } from './agent/agent.module';
import { AggregatorModule } from './aggregator/aggregator.module';
import { OutletModule } from './outlet/outlet.module';
import { AgentAuthenticationModule } from './agent-authentication/agent-authentication.module';
import { CustomerModule } from './customer/customer.module';
import { CustomerClassModule } from './customer-class/customer-class.module';
import { CustomerProofOfAddressModule } from './customer-proof-of-address/customer-proof-of-address.module';
import { CustomerRegistrationModule } from './customer-registration/customer-registration.module';
import { CustomerAuthenticationModule } from './customer-authentication/customer-authentication.module';
import { CustomerBeneficiaryModule } from './customer-beneficiary/customer-beneficiary.module';
import { CustomerComplianceModule } from './customer-compliance/customer-compliance.module';
import { CustomerEligibilityModule } from './customer-eligibility/customer-eligibility.module';
import { CustomerFundingInstrumentModule } from './customer-funding-instrument/customer-funding-instrument.module';
import { CustomerPreferenceModule } from './customer-preference/customer-preference.module';
import { CustomerRiskProfileModule } from './customer-risk-profile/customer-risk-profile.module';
import { CustomerWalletModule } from './customer-wallet/customer-wallet.module';
import { CustomerOnboardingModule } from './customer-onboarding/customer-onboarding.module';
import { CapabilityPolicyModule } from './policy/capability-policy.module';
import { A7ProductPolicyModule } from './policy/a7-product-policy.module';
import { A7ProductCustomerBindingModule } from './policy/a7-product-customer-binding.module';
import { A7ProductCommandModule } from './policy/a7-product-command.module';
import { A7ProductNotificationDeliveryModule } from './policy/a7-product-notification-delivery.module';
import { A7ProductLifecycleModule } from './policy/a7-product-lifecycle.module';
import { A7ProductFinancialEffectModule } from './policy/a7-product-financial-effect.module';
import { A7ProductReconciliationModule } from './policy/a7-product-reconciliation.module';
import { A7ProductDataMinimizationModule } from './policy/a7-product-data-minimization.module';
import { B1BillingEngineModule } from './policy/b1-billing-engine.module';
import { B1PaymentTermModule } from './policy/b1-payment-term.module';
import { B1CampaignEngineModule } from './policy/b1-campaign-engine.module';
import { B1CommercialAnalyticsEngineModule } from './policy/b1-commercial-analytics-engine.module';
import { B1CommercialCatalogModule } from './policy/b1-commercial-catalog.module';
import { B1CommercialGovernanceEngineModule } from './policy/b1-commercial-governance-engine.module';
import { B1ReferralEngineModule } from './policy/b1-referral-engine.module';
import { B1RevenueRecognitionEngineModule } from './policy/b1-revenue-recognition-engine.module';
import { B1FeeEngineModule } from './policy/b1-fee-engine.module';
import { B2CustomerActivationReadinessModule } from './policy/b2-customer-activation-readiness.module';
import { B2MerchantAgentActivationReadinessModule } from './policy/b2-merchant-agent-activation-readiness.module';
import { B2ActivationWorkflowModule } from './policy/b2-activation-workflow.module';
import { B2ConsentModule } from './policy/b2-consent.module';
import { B2ApiConsumerModule } from './policy/b2-api-consumer.module';
import { B2WebhookModule } from './policy/b2-webhook.module';
import { B2PublicApiAuthenticationModule } from './policy/b2-public-api-authentication.module';
import { B2FAccountMappingModule } from './policy/b2f-account-mapping.module';
import { B2FAccountingTreatmentModule } from './policy/b2f-accounting-treatment.module';
import { B2FFinanceControlModule } from './policy/b2f-finance-control.module';
import { B2FFiscalPeriodModule } from './policy/b2f-fiscal-period.module';
import { B2FJournalGovernanceModule } from './policy/b2f-journal-governance.module';
import { buildPinoHttpOptions } from './production/pino-config';
import { BankModule } from './bank/bank.module';
import { BeneficiaryModule } from './beneficiary/beneficiary.module';
import { FeeModule } from './fee/fee.module';
import { HealthModule } from './health/health.module';
import { DepositModule } from './deposit/deposit.module';
import { LedgerModule } from './ledger/ledger.module';
import { FinanceOperationsModule } from './finance-operations/finance-operations.module';
import { PlatformFundsModule } from './platform-funds/platform-funds.module';
import { SettlementReconciliationModule } from './settlement-reconciliation/settlement-reconciliation.module';
import { InstitutionModule } from './institution/institution.module';
import { LimitModule } from './limit/limit.module';
import { MaturityModule } from './maturity/maturity.module';
import { OperationsModule } from './operations/operations.module';
import { FraudModule } from './fraud/fraud.module';
import { ComplianceModule } from './compliance/compliance.module';
import { DisputesModule } from './disputes/disputes.module';
import { MobileModule } from './mobile/mobile.module';
import { PrivacyModule } from './privacy/privacy.module';
import { PerformanceModule } from './performance/performance.module';
import { PaymentModule } from './payment/payment.module';
import { PartnerModule } from './partner/partner.module';
import { ProductionModule } from './production/production.module';
import { ProductGovernanceModule } from './product-governance/product-governance.module';
import { QuoteModule } from './quote/quote.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { ScheduledTransferModule } from './scheduled-transfer/scheduled-transfer.module';
import { TransferModule } from './transfer/transfer.module';
import { VirtualAccountModule } from './virtual-account/virtual-account.module';
import { WithdrawalModule } from './withdrawal/withdrawal.module';
import { FinancialCommitmentModule } from './financial-commitment/financial-commitment.module';
import { AdminModule } from './admin/admin.module';
import { CapabilityRegistryModule } from './capability-registry/capability.module';
import { AuthorizationCatalogueModule } from './authorization-catalogue/authorization-catalogue.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { CommercialDecisionModule } from './commercial-decision/commercial-decision.module';
import { CommissionModule } from './commission/commission.module';
import { CommercialAccountingModule } from './commercial-accounting/commercial-accounting.module';
import { RewardModule } from './reward/reward.module';
import { FeeRulesModule } from './fee-rules/fee-rules.module';
import { CustomerMessagesModule } from './customer-messages/customer-messages.module';
import { SecuritySettingsModule } from './security-settings/security-settings.module';
import { CommercialConfigurationModule } from './commercial-configuration/commercial-configuration.module';
import { LimitCatalogModule } from './limit-catalog/limit-catalog.module';
import { ProductCatalogModule } from './product-catalog/product-catalog.module';
import { CustomerAppModule } from './customer-app/customer-app.module';
import { CustomerCredentialRecoveryModule } from './customer-recovery/customer-credential-recovery.module';
import { CustomerFundingModule } from './customer-funding/customer-funding.module';
import { NotificationModule } from './notification/notification.module';
import { SupportModule } from './support/support.module';
import { SupportAuthenticationModule } from './support-authentication/support-authentication.module';
import { LocalAdminAuthenticationModule } from './local-admin-authentication/local-admin-authentication.module';
import { WalletModule } from './wallet/wallet.module';
import { ProtectedAuthorityModule } from './authorization/protected-authority.module';
import { WorkforceVisibilityModule } from './workforce-visibility/workforce-visibility.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
    }),
    LoggerModule.forRoot({
      pinoHttp: buildPinoHttpOptions(),
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => createDatabaseOptions(validateEnvironment(process.env)),
    }),
    ProtectedAuthorityModule,
    WorkforceVisibilityModule,
    HealthModule,
    AgentModule,
    AggregatorModule,
    OutletModule,
    AgentAuthenticationModule,
    AuthorizationModule,
    CustomerModule,
    CustomerClassModule,
    CustomerProofOfAddressModule,
    CustomerRegistrationModule,
    CustomerAuthenticationModule,
    CustomerBeneficiaryModule,
    CustomerComplianceModule,
    CustomerOnboardingModule,
    CapabilityPolicyModule,
    A7ProductPolicyModule,
    A7ProductCustomerBindingModule,
    A7ProductCommandModule,
    A7ProductNotificationDeliveryModule,
    A7ProductLifecycleModule,
    A7ProductFinancialEffectModule,
    A7ProductReconciliationModule,
    A7ProductDataMinimizationModule,
    B1BillingEngineModule,
    B1PaymentTermModule,
    B1CampaignEngineModule,
    B1CommercialAnalyticsEngineModule,
    B1CommercialCatalogModule,
    B1CommercialGovernanceEngineModule,
    B1FeeEngineModule,
    B1ReferralEngineModule,
    B1RevenueRecognitionEngineModule,
    B2CustomerActivationReadinessModule,
    B2MerchantAgentActivationReadinessModule,
    B2ActivationWorkflowModule,
    B2ConsentModule,
    B2ApiConsumerModule,
    B2WebhookModule,
    B2PublicApiAuthenticationModule,
    B2FAccountMappingModule,
    B2FAccountingTreatmentModule,
    B2FFinanceControlModule,
    B2FFiscalPeriodModule,
    B2FJournalGovernanceModule,
    CustomerEligibilityModule,
    CustomerWalletModule,
    CustomerFundingInstrumentModule,
    CustomerPreferenceModule,
    CustomerRiskProfileModule,
    BankModule,
    BeneficiaryModule,
    DepositModule,
    FeeModule,
    LedgerModule,
    InstitutionModule,
    FinanceOperationsModule,
    PlatformFundsModule,
    SettlementReconciliationModule,
    LimitModule,
    MaturityModule,
    OperationsModule,
    // ARENA 3D Group 22: fraud signal detection. Exported for the operations centre.
    FraudModule,
    // ARENA 3D Group 23: compliance register and audit evidence export.
    ComplianceModule,
    // ARENA 3D Group 24: complaints and transaction disputes.
    DisputesModule,
    // ARENA 3D Group 25: mobile client support states and adoption visibility.
    MobileModule,
    // ARENA 3D Group 27: privacy and retention (erasure requests).
    PrivacyModule,
    // ARENA 3D Group 28: performance acceptance (plan shape, not timings).
    PerformanceModule,
    PartnerModule,
    PaymentModule,
    ProductionModule,
    ProductGovernanceModule,
    QuoteModule,
    ReconciliationModule,
    TransferModule,
    ScheduledTransferModule,
    VirtualAccountModule,
    WalletModule,
    WithdrawalModule,
    FinancialCommitmentModule,
    AdminModule,
    CapabilityRegistryModule,
    AuthorizationCatalogueModule,
    DashboardModule,
    CommercialDecisionModule,
    CommissionModule,
    CommercialAccountingModule, // V1-COMMERCIAL-ACCOUNTING-IMPLEMENTATION-01 (inert unless enabled)
    RewardModule,
    FeeRulesModule,
    SecuritySettingsModule,
    CustomerMessagesModule,
    LimitCatalogModule,
    ProductCatalogModule,
    CommercialConfigurationModule, // Arena 3: read-only preview + governed change history
    CustomerAppModule,
    CustomerCredentialRecoveryModule,
    CustomerFundingModule,
    NotificationModule,
    SupportModule,
    SupportAuthenticationModule,
    LocalAdminAuthenticationModule,
  ],
  providers: [{ provide: APP_GUARD, useExisting: RuntimeAccessGuard }],
})
export class AppModule {}
