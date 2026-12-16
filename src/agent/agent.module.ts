import { CustomerBeneficiaryModule } from '../customer-beneficiary/customer-beneficiary.module';
import { AgentBeneficiaryMeController } from './agent-beneficiary-me.controller';
import { AgentVerifiedPhoneService } from './agent-verified-phone.service';
import { AgentVerifiedPhoneController } from './agent-verified-phone.controller';
import { KycTierModule } from '../kyc-verification/kyc-tier.module';
import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { OperationsModule } from '../operations/operations.module';
import { InstitutionModule } from '../institution/institution.module';
import { Agent } from './agent.entity';
import { AgentApplication } from './agent-application.entity';
import { AgentClass } from './agent-class.entity';
import { AgentApplicationService } from './agent-application.service';
import { AgentClassService } from './agent-class.service';
import { AgentLifecycleService } from './agent-lifecycle.service';
import { AgentReceivingNumberService } from './agent-receiving-number.service';
import { AgentReceivingNumber } from './agent-receiving-number.entity';
import { IdentityEligibilityService } from './identity-eligibility.service';
import { RecipientResolutionService } from './recipient-resolution.service';
import { RecipientResolutionController } from './recipient-resolution.controller';
import {
  AgentReceivingNumberController,
  AgentReceivingNumberInternalController,
} from './agent-receiving-number.controller';
import { AgentServiceCapabilityService } from './agent-service-capability.service';
import { AgentTransactionAuthorizationService } from './agent-transaction-authorization.service';
import { AgentFinancialExecutionService } from './agent-financial-execution.service';
import { AgentCashInService } from './agent-cash-in.service';
import { AgentApplicationAdminController } from './agent-application-admin.controller';
import { AgentApplicationPublicController } from './agent-application-public.controller';
import { AgentClassController } from './agent-class.controller';
import { AgentClassTransitionController } from './agent-class-transition.controller';
import { AgentClassTransitionService } from './agent-class-transition.service';
import { AgentLifecycleController } from './agent-lifecycle.controller';
import { AgentCashInController } from './agent-cash-in.controller';
import { AgentAuthenticationModule } from '../agent-authentication/agent-authentication.module';
import { LedgerModule } from '../ledger/ledger.module';
import { WalletModule } from '../wallet/wallet.module';
import { CustomerModule } from '../customer/customer.module';
import { CustomerClassModule } from '../customer-class/customer-class.module';
import { CustomerAuthenticationModule } from '../customer-authentication/customer-authentication.module';
import { AgentCashOutService } from './agent-cash-out.service';
import { AgentCashOutController } from './agent-cash-out.controller';
import { AgentCashToCashService, CashToCashFundingAuthority } from './agent-cash-to-cash.service';
import {
  CASH_TO_CASH_FUNDING_POLICY_AUTHORITY,
  UnavailableCashToCashFundingPolicyAuthority,
} from './cash-to-cash-funding-policy';
import { AgentCashToCashController } from './agent-cash-to-cash.controller';
import { AgentCashToCashClaimService } from './agent-cash-to-cash-claim.service';
import { AgentCashToCashOperationHandoffService } from './agent-cash-to-cash-operation-handoff.service';
import { AgentCashToCashOperationHandoffController } from './agent-cash-to-cash-operation-handoff.controller';
import { AgentCashToCashRecoveryService } from './agent-cash-to-cash-recovery.service';
import { AgentCashToCashRecoveryController } from './agent-cash-to-cash-recovery.controller';
import { AgentCashToCashCancellationService } from './agent-cash-to-cash-cancellation.service';
import { AgentCashToCashCancellationController } from './agent-cash-to-cash-cancellation.controller';
import { AgentCashToCashClaimController } from './agent-cash-to-cash-claim.controller';
import { AgentCashToCashOperationsController } from './agent-cash-to-cash-operations.controller';
import { AgentCashToCashExpiryStatusController } from './agent-cash-to-cash-expiry-status.controller';
import { AgentCashToCashExpiryService } from './agent-cash-to-cash-expiry.service';
import { AgentCashToCashExpiryWorker } from './agent-cash-to-cash-expiry-worker.service';
import { CashToCashTransfer } from './cash-to-cash.entity';
import { AgentFundingService } from './agent-funding.service';
import { AgentFundingController } from './agent-funding.controller';
import { AgentAppController } from './agent-app.controller';
import { AgentTransactionHistoryService } from './agent-transaction-history.service';
import { AgentLimitViewService } from './agent-limit-view.service';
import { AgentDeskOtpController } from './agent-desk-otp.controller';
import { AgentDeskOtpService } from './agent-desk-otp.service';
import { CashOutInstitutionResolver } from './cash-out-institution.resolver';
import { CashToCashClaimFinancialContext } from './cash-to-cash-claim-authorization';
import { CashToCashWorkforceScope } from './cash-to-cash-workforce-scope';
import { CashToCashReconciliationService } from './cash-to-cash-reconciliation.service';
import { CashToCashReconciliationController } from './cash-to-cash-reconciliation.controller';
import { CashOutReconciliationService } from './cash-out-reconciliation.service';
import { CashOutReconciliationController } from './cash-out-reconciliation.controller';
import { NotificationModule } from '../notification/notification.module';
import { OutletModule } from '../outlet/outlet.module';
import { LimitCatalogModule } from '../limit-catalog/limit-catalog.module';
import { CommercialDecisionModule } from '../commercial-decision/commercial-decision.module';
import { FeeRulesModule } from '../fee-rules/fee-rules.module';
import { CommissionModule } from '../commission/commission.module';
import { CommercialAccountingModule } from '../commercial-accounting/commercial-accounting.module';
import { AuthorizationModule } from '../authorization/authorization.module';

@Module({
  imports: [
    forwardRef(() => KycTierModule),
    // ARENA 3 / Arena 2 consolidation — publishes AGENT_INSTITUTION_RESOLVER,
    // FINANCIAL_CONTEXT_RESOLVER and InstitutionWorkforceScopeService as the single authoritative
    // institutional boundary. Cash-Out and Cash-to-Cash consume these tokens instead of local
    // placeholders; no module in this file derives an institution by itself.
    forwardRef(() => InstitutionModule),
    OperationsModule,
    CustomerBeneficiaryModule,
    CustomerClassModule,
    // V1-ADMIN-AUTHORIZATION-HARDENING-01: AgentLifecycleController now calls
    // AuthorizationService.requireFunction() for catalogue-backed function checks.
    AuthorizationModule,
    LedgerModule,
    WalletModule,
    CustomerModule,
    CustomerAuthenticationModule,
    NotificationModule, // V1-AGENT-MFA-API-01 — provider-neutral direct SMS for desk OTP
    OutletModule,
    LimitCatalogModule,
    // V1-COMMERCIAL-DECISION-03A — CASH_TO_WALLET commercial snapshot wiring (pilot extension):
    // read-only fee resolution + immutable snapshot inside the existing SERIALIZABLE agent
    // financial execution boundary. No charging, no fee engine wiring.
    CommercialDecisionModule,
    FeeRulesModule,
    CommissionModule, // V1-COMMERCIAL-IMPLEMENTATION-02 — CommissionEngine for flow snapshot sites
    CommercialAccountingModule, // V1-COMMERCIAL-ACCOUNTING-IMPLEMENTATION-01 (inert unless enabled)
    TypeOrmModule.forFeature([
      Agent,
      AgentClass,
      AgentApplication,
      AgentReceivingNumber,
      CashToCashTransfer,
    ]),
    forwardRef(() => AgentAuthenticationModule),
  ],
  controllers: [
    AgentAppController,
    AgentVerifiedPhoneController,
    AgentBeneficiaryMeController,
    AgentApplicationPublicController,
    AgentApplicationAdminController,
    AgentClassController,
    // V1-AGENT-CLASS-LIFECYCLE-01 — registered before the shared `internal/agents` prefix so
    // `:id/class*` is never shadowed by the generic detail surface.
    AgentClassTransitionController,
    AgentLifecycleController,
    AgentReceivingNumberController,
    AgentReceivingNumberInternalController,
    RecipientResolutionController,
    AgentCashInController,
    AgentCashOutController,
    CashOutReconciliationController,
    CashToCashReconciliationController,
    AgentCashToCashController,
    AgentCashToCashClaimController,
    AgentCashToCashCancellationController,
    AgentCashToCashRecoveryController,
    AgentCashToCashOperationHandoffController,
    AgentCashToCashOperationsController,
    AgentCashToCashExpiryStatusController,
    AgentFundingController,
    AgentDeskOtpController, // V1-AGENT-MFA-API-01 — issue-only desk OTP challenge surface
  ],
  providers: [
    CashOutInstitutionResolver,
    CashToCashClaimFinancialContext,
    CashOutReconciliationService,
    CashToCashReconciliationService,
    CashToCashWorkforceScope,
    AgentVerifiedPhoneService,
    AgentClassService,
    AgentApplicationService,
    AgentReceivingNumberService,
    AgentTransactionHistoryService, // V1-AGENT-HISTORY-01 — read-only unified history projection
    AgentLimitViewService, // Agent limits view — read-only projection of the authoritative limit catalogue
    RecipientResolutionService,
    IdentityEligibilityService,
    AgentServiceCapabilityService,
    // V1-AGENT-CLASS-LIFECYCLE-01 — readiness, impact preview, governed switch and audit-derived
    // history for a live Agent's class. No new table, no new migration.
    AgentClassTransitionService,
    AgentTransactionAuthorizationService,
    AgentFinancialExecutionService,
    AgentCashInService,
    AgentCashOutService,
    AgentCashToCashService,
    CashToCashFundingAuthority,
    UnavailableCashToCashFundingPolicyAuthority,
    {
      provide: CASH_TO_CASH_FUNDING_POLICY_AUTHORITY,
      useExisting: UnavailableCashToCashFundingPolicyAuthority,
    },
    AgentCashToCashClaimService,
    AgentCashToCashCancellationService,
    AgentCashToCashRecoveryService,
    AgentCashToCashOperationHandoffService,
    AgentCashToCashExpiryService,
    AgentCashToCashExpiryWorker,
    AgentLifecycleService,
    AgentFundingService,
    AgentDeskOtpService, // V1-AGENT-MFA-API-01 — canonical-challenge issuance for desk flows
  ],
  exports: [
    AgentClassService,
    AgentClassTransitionService,
    AgentApplicationService,
    AgentLifecycleService,
    AgentReceivingNumberService,
    RecipientResolutionService,
    AgentServiceCapabilityService,
    AgentTransactionAuthorizationService,
    AgentFinancialExecutionService,
    AgentCashInService,
    AgentCashOutService,
    AgentCashToCashService,
    AgentCashToCashClaimService,
    AgentCashToCashExpiryService,
    AgentFundingService,
    // V1-SPRINT3-AGENT-HISTORY-API-01: exported for the workforce investigation read
    // (AdminAgentController GET /internal/agents/:id/transactions). Read-only projection;
    // no new mutation surface is exposed.
    AgentTransactionHistoryService,
  ],
})
export class AgentModule {}
