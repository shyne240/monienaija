import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import type { Environment } from '../config/environment';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AuthorizationService } from '../authorization/authorization.service';
import { ProtectedAuthorityService } from '../authorization/protected-authority.service';
import { AuditService } from '../operations/audit.service';
import { FeeModule } from '../fee/fee.module';
import { LedgerModule } from '../ledger/ledger.module';
import { OperationsModule } from '../operations/operations.module';
import { WorkerSupervisorService } from '../operations/worker-supervisor.service';
import { ProtectedAuthorityModule } from '../authorization/protected-authority.module';
import { FeeRulesModule } from '../fee-rules/fee-rules.module';
import { LimitCatalogModule } from '../limit-catalog/limit-catalog.module';
import { PaymentModule } from '../payment/payment.module';
import { KycTierModule } from '../kyc-verification/kyc-tier.module';
import { InstitutionModule } from '../institution/institution.module';

import { BankingProviderRegistry } from './banking-provider.registry';
import {
  BANKING_PROVIDER_CAPABILITY_SOURCE,
  BankingProviderGovernanceService,
} from './banking-provider-governance.service';
import { BankingReadinessService } from './banking-readiness.service';
import { BankingOutboundService } from './banking-outbound.service';
import { BankToWalletReturnExecutionService } from './bank-to-wallet-return-execution.service';
import { BankingInboundService } from './banking-inbound.service';
import { BankingVirtualAccountService } from './banking-virtual-account.service';
import { BankingReconciliationService } from './banking-reconciliation.service';
import { BankingWebhookService } from './banking-webhook.service';
import { BankingDispatchWorker } from './banking-dispatch-worker.service';
import { BankingCommitmentBridgeService } from './banking-commitment-bridge.service';
import { BankingFeeBindingService } from './banking-fee-binding.service';
import { WalletToBankPricingService } from './wallet-to-bank-pricing.service';
import { CommercialAccountingModule } from '../commercial-accounting/commercial-accounting.module';
import { CustomerClassModule } from '../customer-class/customer-class.module';
import { BankingAgentFundingService } from './banking-agent-funding.service';
import { AgentFloatFundingService } from './agent-float-funding.service';
import { OperationalFundsVisibilityService } from './operational-funds-visibility.service';
import {
  AGENT_FLOAT_FUNDING_AUTHORITY,
  PolicyAgentFloatFundingAuthority,
  UnavailableAgentFloatFundingAuthority,
} from './agent-float-funding-authority';
import { BankingAgentController } from './banking-agent.controller';
import { CustomerBeneficiaryModule } from '../customer-beneficiary/customer-beneficiary.module';
import { BankingWithdrawalExecutionAuthority } from './banking-withdrawal-execution-authority';
import { BankingExternalOperationStatusVerifier } from './banking-external-operation-status-verifier';
import { BankingInboundFundingVerifier } from './banking-inbound-funding-verifier';
import { BankingInboundInstitutionAuthority } from './banking-inbound-institution-authority';
import { BankingAdminController } from './banking-admin.controller';

import { BankingCustomerController } from './banking-customer.controller';
import { BankingWebhookController } from './banking-webhook.controller';
import { BankingDirectoryService } from './banking-directory.service';
import { BankingAccountEnquiryService } from './banking-account-enquiry.service';
import { BankingTransferPricingController } from './banking-transfer-pricing.controller';
import {
  AgentBankingDirectoryController,
  CustomerBankingDirectoryController,
} from './banking-directory.controller';
import { BankBeneficiaryCreationService } from './bank-beneficiary-creation.service';
import {
  AgentBankBeneficiaryController,
  CustomerBankBeneficiaryController,
} from './bank-beneficiary.controller';
import { buildBankingRegistry } from './banking.config';
import { BankingCredentialEncryptionService } from './banking-credential-encryption.service';
import { BankingCredentialProfileService } from './banking-credential-profile.service';
import { BankingCredentialProfileController } from './banking-credential-profile.controller';
import { GovernedMonnifyCredentialSource } from './banking-credential-source';
import { PostgresWebhookAttribution } from './banking-webhook.config';
import { MonnifyIdentityAssertionService } from './monnify-identity-assertion.service';
import type { MonnifyHttpClient } from './monnify/monnify.http';
import { BankToWalletExceptionService } from './bank-to-wallet-exception.service';
import { BankToWalletService } from './bank-to-wallet.service';

export const BANKING_RUNTIME = Symbol('BANKING_RUNTIME');
/** Shared mutable box: lets the profile service see the registry built after it. */
export const BANKING_REGISTRY_HOLDER = Symbol('BANKING_REGISTRY_HOLDER');
interface RegistryHolder {
  registry: { find: (key: string) => unknown } | null;
}
export const BANKING_PROVIDER_KEYS = Symbol('BANKING_PROVIDER_KEYS');
/**
 * Optional provider transport, supplied only by an acceptance/integration test.
 *
 * Deliberately a symbol with no binding: production code can never resolve it, and nothing maps an
 * environment variable onto it. A test overrides it explicitly, and `resolveMonnifyTransport` still
 * refuses it unless `BANKING_DETERMINISTIC_PROVIDER_TRANSPORT` marks the process as a deterministic
 * run — so an override can never be silently honoured in a process that could move money.
 */
export const BANKING_MONNIFY_TRANSPORT = Symbol('BANKING_MONNIFY_TRANSPORT');

export interface BankingRuntime {
  readonly enabled: boolean;
  readonly environment: 'sandbox' | 'production';
  readonly registeredProviders: readonly string[];
  readonly skippedProviders: readonly { provider: string; reason: string }[];
}

/**
 * The banking application module.
 *
 * Registration is resolved once at module construction from configuration, and the registry it
 * produces is injected everywhere else. Two properties matter:
 *
 * 1. **Nothing is registered by default.** `BANKING_ENABLED` is false and every provider needs its
 *    own credentials, so importing this module into an application cannot begin moving money. The
 *    module is always importable and always safe to import.
 * 2. **Everything downstream is a consumer of the registry, never of configuration.** A service asks
 *    "is this capability usable for this institution"; it never asks "are credentials present". That
 *    keeps the approval, credential, operational and entitlement distinctions in exactly one place.
 */
@Module({
  imports: [
    AuthorizationModule,
    FeeModule,
    ProtectedAuthorityModule,
    LedgerModule,
    OperationsModule,
    // Bank-account beneficiary persistence reuses the existing customer-beneficiary model
    // and its TypeORM feature set; importing the module avoids re-declaring the entities.
    // Circular guard: banking does not depend on customer-beneficiary controllers.
    CustomerBeneficiaryModule,
    FeeRulesModule,
    CommercialAccountingModule,
    CustomerClassModule,
    LimitCatalogModule,
    PaymentModule,
    KycTierModule,
    InstitutionModule,
  ],
  providers: [
    {
      provide: BANKING_RUNTIME,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>): BankingRuntime => {
        const logger = new Logger('BankingRegistration');
        const result = buildBankingRegistry(
          {
            enabled: config.get('BANKING_ENABLED', { infer: true }),
            environment: config.get('BANKING_ENVIRONMENT', { infer: true }),
            contractCode: config.get('BANKING_MONNIFY_CONTRACT_CODE', { infer: true }),
            apiKey: config.get('BANKING_MONNIFY_API_KEY', { infer: true }),
            secretKey: config.get('BANKING_MONNIFY_SECRET_KEY', { infer: true }),
            disbursementSourceAccountNumber: config.get(
              'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
              { infer: true },
            ),
            refundsEnabled: config.get('BANK_TO_WALLET_RETURN_EXECUTION_ENABLED', {
              infer: true,
            }),
          },
          logger,
        );
        return {
          enabled: config.get('BANKING_ENABLED', { infer: true }),
          environment: config.get('BANKING_ENVIRONMENT', { infer: true }),
          registeredProviders: result.registered,
          skippedProviders: result.skipped,
        };
      },
    },
    BankingCredentialEncryptionService,
    // A single mutable box shared by the profile service and the registry factory below, so neither
    // has to depend on the other's construction order.
    { provide: BANKING_REGISTRY_HOLDER, useValue: { registry: null } },
    {
      provide: BankingCredentialProfileService,
      inject: [
        DataSource,
        AuthorizationService,
        ProtectedAuthorityService,
        BankingCredentialEncryptionService,
        AuditService,
        ConfigService,
        BANKING_REGISTRY_HOLDER,
      ],
      useFactory: (
        db: DataSource,
        auth: AuthorizationService,
        protectedAuthority: ProtectedAuthorityService,
        encryption: BankingCredentialEncryptionService,
        audit: AuditService,
        config: ConfigService<Environment, true>,
        registryHolder: RegistryHolder,
      ) =>
        new BankingCredentialProfileService(
          db,
          auth,
          protectedAuthority,
          encryption,
          audit,
          () => ({
            nodeEnv: config.get('NODE_ENV', { infer: true }),
            productionEnabled:
              config.get('BANK_TO_WALLET_PRODUCTION_ENABLED', { infer: true }) === true,
            bankingEnabled: config.get('BANKING_ENABLED', { infer: true }) === true,
          }),
          // The registry is constructed after this service and closes over it, so this indirection
          // is resolved lazily rather than injected — injecting it directly would be a cycle.
          registryHolder,
        ),
    },
    {
      // The live registry. Resolved once and shared: a second registry instance would let one part of
      // the application believe a provider is registered while another believes it is not.
      //
      // The *adapter*, however, resolves its credential material per call through a governed source, so
      // an approved profile in the Admin Web takes effect without a restart. What is fixed at boot is
      // only which provider keys exist and what they can do — code facts that a credential change must
      // never be able to alter.
      provide: BankingProviderRegistry,
      inject: [
        ConfigService,
        BANKING_RUNTIME,
        BankingCredentialProfileService,
        BANKING_REGISTRY_HOLDER,
        {
          token: BANKING_MONNIFY_TRANSPORT,
          // Absent by default: an unbound token would break every existing context, so the parameter
          // is explicitly optional rather than required.
          optional: true,
        },
      ],
      useFactory: (
        config: ConfigService<Environment, true>,
        _runtime: BankingRuntime,
        profiles: BankingCredentialProfileService,
        registryHolder: RegistryHolder,
        transport?: MonnifyHttpClient,
      ): BankingProviderRegistry => {
        const logger = new Logger('BankingRegistration');
        const bankingEnvironment = config.get('BANKING_ENVIRONMENT', { infer: true });
        const staticCredentials = {
          contractCode: config.get('BANKING_MONNIFY_CONTRACT_CODE', { infer: true }) ?? '',
          apiKey: config.get('BANKING_MONNIFY_API_KEY', { infer: true }) ?? '',
          secretKey: config.get('BANKING_MONNIFY_SECRET_KEY', { infer: true }) ?? '',
          disbursementSourceAccountNumber: config.get(
            'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
            { infer: true },
          ),
        };
        // `BANKING_ENABLED` no longer requires static secrets: an approved profile can supply them.
        // It does still gate whether a provider is registered at all, which is an operational switch.
        const hasStaticOrGovernedSecrets =
          Boolean(
            staticCredentials.contractCode &&
              staticCredentials.apiKey &&
              staticCredentials.secretKey,
          ) || profiles !== undefined;
        const result = buildBankingRegistry(
          {
            enabled: config.get('BANKING_ENABLED', { infer: true }) && hasStaticOrGovernedSecrets,
            environment: bankingEnvironment,
            contractCode: staticCredentials.contractCode,
            apiKey: staticCredentials.apiKey,
            secretKey: staticCredentials.secretKey,
            disbursementSourceAccountNumber: staticCredentials.disbursementSourceAccountNumber,
            refundsEnabled: config.get('BANK_TO_WALLET_RETURN_EXECUTION_ENABLED', {
              infer: true,
            }),
            // Undefined in every real deployment. Refused unless the deterministic flag is set.
            ...(transport === undefined ? {} : { transport }),
            // Consulted on every call, so an approval changes what the adapter uses immediately.
            credentials: new GovernedMonnifyCredentialSource(
              bankingEnvironment,
              {
                resolve: (environment) => profiles.decryptForAdapter(environment),
                hasStoredProfile: async (environment) => {
                  const status = await profiles.profileIsUnreadable(environment);
                  return status;
                },
              },
              null,
            ),
          },
          logger,
        );
        // Report whether a usable profile exists yet, without ever printing a credential. An operator
        // reading startup logs should be able to tell "registered but uncredentialed" from "ready".
        void profiles.hasApprovedProfile(bankingEnvironment).then((ready) => {
          if (ready) {
            logger.log(`MONNIFY has an approved ${bankingEnvironment} credential profile`);
          } else {
            logger.warn(
              `MONNIFY has no approved ${bankingEnvironment} credential profile yet; calls will be refused locally until one is approved in the Admin Web`,
            );
          }
        });
        // Publish the registry into the shared box so `adapterEvidence` can reach it.
        registryHolder.registry = result.registry;
        return result.registry;
      },
    },
    {
      provide: BANKING_PROVIDER_KEYS,
      inject: [BANKING_RUNTIME],
      useFactory: (runtime: BankingRuntime): readonly string[] => runtime.registeredProviders,
    },
    BankingReadinessService,
    {
      // The registry is the sole capability source: a proposed configuration can never claim a
      // capability the adapter does not implement.
      provide: BANKING_PROVIDER_CAPABILITY_SOURCE,
      inject: [BankingProviderRegistry],
      useFactory: (registry: BankingProviderRegistry) => registry,
    },
    BankingProviderGovernanceService,
    BankingOutboundService,
    {
      // Refund execution is fail-closed: the boolean never defaults from a provider capability.
      provide: BankToWalletReturnExecutionService,
      inject: [DataSource, BankingProviderRegistry, ConfigService],
      useFactory: (
        db: DataSource,
        registry: BankingProviderRegistry,
        config: ConfigService<Environment, true>,
      ) =>
        new BankToWalletReturnExecutionService(
          db,
          registry,
          config.get('BANK_TO_WALLET_RETURN_EXECUTION_ENABLED', { infer: true }) === true,
        ),
    },
    BankingInboundService,
    BankingVirtualAccountService,
    BankingReconciliationService,
    BankingCommitmentBridgeService,
    WalletToBankPricingService,
    BankingFeeBindingService,
    {
      provide: BankingAgentFundingService,
      inject: [
        DataSource,
        BankingProviderRegistry,
        BankingReadinessService,
        BankingVirtualAccountService,
        BANKING_RUNTIME,
      ],
      useFactory: (
        db: DataSource,
        registry: BankingProviderRegistry,
        readiness: BankingReadinessService,
        accounts: BankingVirtualAccountService,
        runtime: BankingRuntime,
      ) => new BankingAgentFundingService(db, registry, readiness, accounts, runtime.environment),
    },
    // The runtime authority is the one that approves nothing. A deployment that exports an approved
    // funding policy is still wired to this class until an operator deliberately swaps it for
    // PolicyAgentFloatFundingAuthority, and even then production stays withheld. Wiring a policy
    // reader as the default would mean a database row could silently authorize money movement.
    {
      provide: AGENT_FLOAT_FUNDING_AUTHORITY,
      useClass: UnavailableAgentFloatFundingAuthority,
    },
    PolicyAgentFloatFundingAuthority,
    OperationalFundsVisibilityService,
    AgentFloatFundingService,
    BankingInboundInstitutionAuthority,
    PostgresWebhookAttribution,
    MonnifyIdentityAssertionService,
    BankToWalletExceptionService,
    BankToWalletService,
    BankingDirectoryService,
    BankingAccountEnquiryService,
    BankBeneficiaryCreationService,
    {
      provide: BankingWebhookService,
      inject: [
        BankingInboundService,
        ConfigService,
        PostgresWebhookAttribution,
        BankToWalletService,
        BankingOutboundService,
      ],
      useFactory: (
        inbound: BankingInboundService,
        config: ConfigService<Environment, true>,
        attribution: PostgresWebhookAttribution,
        bankToWallet: BankToWalletService,
        outbound: BankingOutboundService,
      ): BankingWebhookService =>
        // One endpoint serves every institution: the provider key is fixed (this is Monnify's
        // endpoint) but the institution is resolved per payment from the receiving account.
        new BankingWebhookService(
          inbound,
          {
            providerKey: 'MONNIFY',
            // An absent secret makes every verification fail closed, which is the correct outcome for
            // a deployment that has not configured the webhook.
            clientSecret: config.get('BANKING_MONNIFY_CLIENT_SECRET', { infer: true }) ?? '',
            environment: config.get('BANKING_ENVIRONMENT', { infer: true }),
            resolveAttribution: (input) => attribution.resolve(input),
          },
          bankToWallet,
          outbound,
        ),
    },
    {
      provide: BankingWithdrawalExecutionAuthority,
      inject: [BankingReadinessService, BANKING_PROVIDER_KEYS, BANKING_RUNTIME],
      useFactory: (
        readiness: BankingReadinessService,
        keys: readonly string[],
        runtime: BankingRuntime,
      ) => new BankingWithdrawalExecutionAuthority(readiness, keys, runtime.environment),
    },
    {
      provide: BankingExternalOperationStatusVerifier,
      inject: [DataSource, BankingProviderRegistry, BankingReadinessService, BANKING_RUNTIME],
      useFactory: (
        db: DataSource,
        registry: BankingProviderRegistry,
        readiness: BankingReadinessService,
        runtime: BankingRuntime,
      ) => new BankingExternalOperationStatusVerifier(db, registry, readiness, runtime.environment),
    },
    {
      provide: BankingInboundFundingVerifier,
      inject: [DataSource, BankingProviderRegistry, BankingReadinessService, BANKING_RUNTIME],
      useFactory: (
        db: DataSource,
        registry: BankingProviderRegistry,
        readiness: BankingReadinessService,
        runtime: BankingRuntime,
      ) => new BankingInboundFundingVerifier(db, registry, readiness, runtime.environment),
    },
    {
      provide: BankingDispatchWorker,
      inject: [ConfigService, BankingOutboundService, WorkerSupervisorService],
      useFactory: (
        config: ConfigService<Environment, true>,
        outbound: BankingOutboundService,
        supervisor: WorkerSupervisorService,
      ): BankingDispatchWorker => {
        const worker = new BankingDispatchWorker(outbound.dataSource, outbound, {
          enabled:
            config.get('BANKING_DISPATCH_WORKER_ENABLED', { infer: true }) ??
            (config.get('BANKING_ENABLED', { infer: true }) && process.env.NODE_ENV !== 'test'),
          pollIntervalMs: config.get('BANKING_DISPATCH_POLL_INTERVAL_MS', { infer: true }),
          leaseMs: config.get('BANKING_DISPATCH_LEASE_MS', { infer: true }),
          maxAttempts: config.get('BANKING_DISPATCH_MAX_ATTEMPTS', { infer: true }),
          intakeDisabled: config.get('BANKING_INTAKE_DISABLED', { infer: true }),
        });
        // Group 15: observation only. The worker's own interval, lease and fence remain the sole
        // scheduling and ownership mechanism.
        worker.attachSupervisor(supervisor);
        return worker;
      },
    },
  ],
  controllers: [
    BankingAdminController,
    BankingAgentController,
    BankingCustomerController,
    BankingWebhookController,
    CustomerBankingDirectoryController,
    AgentBankingDirectoryController,
    CustomerBankBeneficiaryController,
    AgentBankBeneficiaryController,
    BankingTransferPricingController,
    BankingCredentialProfileController,
  ],
  exports: [
    BankingProviderRegistry,
    BANKING_RUNTIME,
    BANKING_PROVIDER_KEYS,
    BankingReadinessService,
    BankingProviderGovernanceService,
    BankingOutboundService,
    BankToWalletReturnExecutionService,
    BankingInboundService,
    BankingVirtualAccountService,
    BankingReconciliationService,
    BankingWebhookService,
    BankingCommitmentBridgeService,
    BankingFeeBindingService,
    BankingAgentFundingService,
    AgentFloatFundingService,
    PolicyAgentFloatFundingAuthority,
    OperationalFundsVisibilityService,
    BankingWithdrawalExecutionAuthority,
    BankingExternalOperationStatusVerifier,
    BankingInboundFundingVerifier,
    BankingInboundInstitutionAuthority,
    BankingDispatchWorker,
    MonnifyIdentityAssertionService,
    BankToWalletExceptionService,
    BankToWalletService,
  ],
})
export class BankingModule {}
