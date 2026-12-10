import { forwardRef, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { Environment } from '../config/environment';
import { AuthorizationService } from '../authorization/authorization.service';
import { ProtectedAuthorityService } from '../authorization/protected-authority.service';
import { AuditService } from '../operations/audit.service';
import { AuthenticationSessionService } from '../customer-authentication/authentication-session.service';
import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import { CustomerTierDefaultClassService } from '../customer-class/customer-tier-default-class.service';
import { CustomerEffectiveConfigurationService } from '../customer-onboarding/customer-effective-configuration.service';
import {
  MonnifyVerificationProvider,
  monnifyOptionsFromEnvironment,
} from '../identity-verification/monnify-verification.provider';
import {
  DojahVerificationProvider,
  dojahOptionsFromEnvironment,
} from '../identity-verification/dojah-verification.provider';
import { PremblyVerificationProvider } from '../identity-verification/prembly-verification.provider';
import {
  deterministicPremblyTransportFromEnvironment,
  premblyHttpsTransport,
  type PremblyTransport,
} from '../identity-verification/prembly-transport';
import {
  KycProviderGovernanceService,
  type KycProviderRuntimeReadiness,
  type ProviderCode,
} from './kyc-provider-governance.service';
import { KycTierPolicyService } from './kyc-tier-policy.service';
import { KycTierPolicyController } from './kyc-tier-policy.controller';
import { KycTierEvidenceReader } from './kyc-tier-evidence.reader';
import { KycTierTransitionService } from './kyc-tier-transition.service';
import { KycTierReviewController } from './kyc-tier-review.controller';
import { CustomerFinancialEligibilityService } from './customer-financial-eligibility.service';
import { KycTierWorker } from './kyc-tier-worker.service';
import { KycCustomerSessionValidator } from './kyc-customer-session-validator';
import { KycCustomerVerificationService } from './kyc-customer-verification.service';
import { customerKycConfigurationFromEnvironment } from './kyc-customer-verification.config';
import { DojahKycProvider } from './dojah-kyc.provider';
import { MonnifyKycProvider } from './monnify-kyc.provider';
import { PremblyKycProvider } from './prembly-kyc.provider';
import { PremblyCredentialController } from './prembly-credential.controller';
import { PremblyCredentialGovernanceService } from './prembly-credential-governance.service';
import { KycProviderSecretEncryptionService } from './kyc-provider-secret-encryption.service';
import { KycWorkforceReviewController } from './kyc-workforce-review.controller';
import { KycWorkforceReviewService } from './kyc-workforce-review.service';
import { KycWorkforceVerificationService } from './kyc-workforce-verification.service';
import { KycAddressVerificationService } from './kyc-address-verification.service';
import { KycEvidenceLifetimePolicyService } from './kyc-evidence-lifetime.service';
import { KycTier3UpgradeService } from './kyc-tier3-upgrade.service';
import { KycAddressVerificationController } from './kyc-address-verification.controller';
import { deterministicAddressSourceFromEnvironment } from './address-evidence-source';
import type { DojahAddressAssuranceSource } from './dojah-assurance-kyc.provider';
import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import type { KycProvider } from './kyc.types';

const KYC_PROVIDER_RUNTIME = 'KYC_PROVIDER_RUNTIME';

/**
 * The deterministic address connector, resolved once and only when a synthetic registry is named.
 * Production never provides one (`deterministicAddressSourceFromEnvironment` refuses
 * NODE_ENV=production), so the address capability stays dispatch-unready there and the governed
 * route cannot select it.
 */
let addressConnector: { value?: DojahAddressAssuranceSource } | null = null;
function deterministicAddressConnector() {
  if (addressConnector === null) {
    addressConnector = { value: deterministicAddressSourceFromEnvironment() };
  }
  return addressConnector.value;
}
const PREMBLY_TRANSPORT = 'PREMBLY_TRANSPORT';

function resolvePremblyTransport(): { transport: PremblyTransport; deterministic: boolean } {
  const deterministic = deterministicPremblyTransportFromEnvironment();
  return {
    transport: deterministic ?? premblyHttpsTransport,
    deterministic: deterministic !== undefined,
  };
}
// Shape-valid placeholder for the deterministic adapter only; it authorises no remote call.
const DETERMINISTIC_PREMBLY_API_KEY = 'deterministic-acceptance-adapter-key';
const PREMBLY_VERIFICATION_ADAPTER = 'PREMBLY_VERIFICATION_ADAPTER';
type ProviderRuntime = {
  providers: readonly KycProvider[];
  readiness: KycProviderRuntimeReadiness;
};
function providerRuntimeFromConfig(
  config: ConfigService<Environment, true>,
  premblyCredentials: PremblyCredentialGovernanceService,
  premblyAdapter: PremblyVerificationProvider,
  deterministicPrembly: boolean,
): ProviderRuntime {
  const monnifyOptions = monnifyOptionsFromEnvironment({
    MONNIFY_VERIFICATION_ENABLED: config.get('MONNIFY_VERIFICATION_ENABLED', { infer: true })
      ? 'true'
      : 'false',
    MONNIFY_API_KEY: config.get('MONNIFY_API_KEY', { infer: true }),
    MONNIFY_SECRET_KEY: config.get('MONNIFY_SECRET_KEY', { infer: true }),
  });
  const dojahOptions = dojahOptionsFromEnvironment({
    DOJAH_VERIFICATION_ENABLED: config.get('DOJAH_VERIFICATION_ENABLED', { infer: true })
      ? 'true'
      : 'false',
    DOJAH_VERIFICATION_ENV: config.get('DOJAH_VERIFICATION_ENV', { infer: true }),
    DOJAH_SECRET_KEY: config.get('DOJAH_SECRET_KEY', { infer: true }),
    DOJAH_APP_ID: config.get('DOJAH_APP_ID', { infer: true }),
  });
  const contractsReviewed = config.get('KYC_PROVIDER_CONTRACTS_REVIEWED', { infer: true });
  const liveCallsReleased = config.get('KYC_PROVIDER_LIVE_CALLS_ENABLED', { infer: true });
  // A deterministic address connector answers the address capability itself, so DOJAH is
  // dispatch-ready without a provider credential — exactly the Prembly precedent below. It is gated
  // by the capability entry in `readiness.capabilities` so it never enables BVN/NIN or enhanced
  // diligence, which remain behind their own contract/launch/credential gates.
  const hasDeterministicAddress = deterministicAddressConnector() !== undefined;
  const readyValues: Record<ProviderCode, boolean> = {
    MONNIFY:
      contractsReviewed &&
      liveCallsReleased &&
      monnifyOptions.enabled === true &&
      typeof monnifyOptions.apiKey === 'string' &&
      monnifyOptions.apiKey.length > 0 &&
      !monnifyOptions.apiKey.includes(':') &&
      typeof monnifyOptions.secretKey === 'string' &&
      monnifyOptions.secretKey.length > 0,
    DOJAH:
      hasDeterministicAddress ||
      (contractsReviewed &&
        liveCallsReleased &&
        dojahOptions.enabled === true &&
        typeof dojahOptions.environment === 'string' &&
        typeof dojahOptions.secretKey === 'string' &&
        dojahOptions.secretKey.length > 0 &&
        typeof dojahOptions.appId === 'string' &&
        dojahOptions.appId.length > 0),
    PREMBLY: false,
    SYNTHETIC: config.get('NODE_ENV', { infer: true }) === 'test',
  };
  const readiness: KycProviderRuntimeReadiness = {
    ...readyValues,
    ...(hasDeterministicAddress
      ? { DOJAH: true, capabilities: { DOJAH: { ADDRESS_VERIFICATION: true as const } } }
      : {}),
    isReady: (provider) =>
      provider === 'PREMBLY'
        ? // A deterministic acceptance adapter answers verification calls itself, so it is ready
          // without a provider credential. Production never selects it, so the credential-governed
          // readiness path is unchanged there.
          deterministicPrembly || premblyCredentials.isRuntimeReady()
        : readyValues[provider],
  };
  return {
    providers: [
      new MonnifyKycProvider(new MonnifyVerificationProvider(monnifyOptions)),
      new DojahKycProvider(new DojahVerificationProvider(dojahOptions)),
      new PremblyKycProvider(premblyAdapter),
    ],
    readiness,
  };
}

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access -- lazy require breaks a Nest DI cycle observed in compiled CI/unit bootstrap */
@Module({
  imports: [
    forwardRef(
      () => require('../authorization/protected-authority.module').ProtectedAuthorityModule,
    ),
    forwardRef(() => require('../authorization/authorization.module').AuthorizationModule),
    forwardRef(() => require('../operations/operations.module').OperationsModule),
    forwardRef(
      () =>
        require('../customer-authentication/customer-authentication.module')
          .CustomerAuthenticationModule,
    ),
    forwardRef(() => require('../customer-class/customer-class.module').CustomerClassModule),
    forwardRef(() => require('../fee-rules/fee-rules.module').FeeRulesModule),
    forwardRef(() => require('../limit-catalog/limit-catalog.module').LimitCatalogModule),
    forwardRef(() => require('../product-catalog/product-catalog.module').ProductCatalogModule),
    forwardRef(() => require('../institution/institution.module').InstitutionModule),
  ],
  /* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access */
  controllers: [
    KycTierPolicyController,
    KycTierReviewController,
    PremblyCredentialController,
    KycWorkforceReviewController,
    KycAddressVerificationController,
  ],
  providers: [
    CustomerFinancialEligibilityService,
    // The HTTPS transport is the production path. A deterministic in-process adapter may replace it
    // only for a governed acceptance run, and only when the environment names a synthetic registry
    // (see `deterministicPremblyTransportFromEnvironment`, which also refuses NODE_ENV=production).
    {
      provide: PREMBLY_TRANSPORT,
      useFactory: () => resolvePremblyTransport().transport,
    },
    {
      provide: KycProviderSecretEncryptionService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new KycProviderSecretEncryptionService(config),
    },
    {
      provide: PremblyCredentialGovernanceService,
      inject: [
        DataSource,
        AuthorizationService,
        ProtectedAuthorityService,
        KycProviderSecretEncryptionService,
        AuditService,
        ConfigService,
        PREMBLY_TRANSPORT,
      ],
      useFactory: (
        db: DataSource,
        auth: AuthorizationService,
        protectedAuthority: ProtectedAuthorityService,
        encryption: KycProviderSecretEncryptionService,
        audit: AuditService,
        config: ConfigService<Environment, true>,
        transport: PremblyTransport,
      ) =>
        new PremblyCredentialGovernanceService(
          db,
          auth,
          protectedAuthority,
          encryption,
          audit,
          config,
          transport,
        ),
    },
    {
      provide: PREMBLY_VERIFICATION_ADAPTER,
      inject: [PremblyCredentialGovernanceService, PREMBLY_TRANSPORT],
      useFactory: (
        credentials: PremblyCredentialGovernanceService,
        transport: PremblyTransport,
      ) => {
        const deterministic = transport !== premblyHttpsTransport;
        return new PremblyVerificationProvider({
          credentialResolver: {
            // The deterministic acceptance adapter validates the key's shape itself but authenticates
            // nothing, so it does not need a managed provider credential. Production never selects
            // that adapter, so the credential-governed path is unchanged there.
            getApiKey: () =>
              deterministic
                ? Promise.resolve(DETERMINISTIC_PREMBLY_API_KEY)
                : credentials.getRuntimeApiKey(),
          },
          transport,
        });
      },
    },

    {
      provide: KycTierPolicyService,
      inject: [DataSource, AuthorizationService, ProtectedAuthorityService],
      useFactory: (
        db: DataSource,
        auth: AuthorizationService,
        protectedAuthority: ProtectedAuthorityService,
      ) => new KycTierPolicyService(db, auth, protectedAuthority),
    },
    { provide: KycTierEvidenceReader, useFactory: () => new KycTierEvidenceReader() },
    {
      provide: KycEvidenceLifetimePolicyService,
      inject: [DataSource],
      useFactory: (db: DataSource) => new KycEvidenceLifetimePolicyService(db),
    },
    {
      provide: KycAddressVerificationService,
      inject: [
        DataSource,
        KycProviderGovernanceService,
        KycEvidenceLifetimePolicyService,
        KycTierEvidenceReader,
      ],
      useFactory: (
        db: DataSource,
        governance: KycProviderGovernanceService,
        lifetimes: KycEvidenceLifetimePolicyService,
        reader: KycTierEvidenceReader,
      ) =>
        // Resolved at composition time: undefined in production and when no registry is named, so
        // the address path degrades to unavailable rather than silently deterministic.
        new KycAddressVerificationService(
          db,
          governance,
          lifetimes,
          deterministicAddressConnector(),
          reader,
        ),
    },
    {
      provide: KYC_PROVIDER_RUNTIME,
      inject: [
        ConfigService,
        PremblyCredentialGovernanceService,
        PREMBLY_VERIFICATION_ADAPTER,
        PREMBLY_TRANSPORT,
      ],
      useFactory: (
        config: ConfigService<Environment, true>,
        credentials: PremblyCredentialGovernanceService,
        adapter: PremblyVerificationProvider,
        transport: PremblyTransport,
      ) =>
        providerRuntimeFromConfig(
          config,
          credentials,
          adapter,
          transport !== premblyHttpsTransport,
        ),
    },
    {
      provide: KycProviderGovernanceService,
      inject: [DataSource, AuthorizationService, ProtectedAuthorityService, KYC_PROVIDER_RUNTIME],
      useFactory: (
        db: DataSource,
        auth: AuthorizationService,
        protectedAuthority: ProtectedAuthorityService,
        runtime: ProviderRuntime,
      ) => new KycProviderGovernanceService(db, auth, protectedAuthority, runtime.readiness),
    },
    {
      provide: KycCustomerSessionValidator,
      inject: [AuthenticationSessionService],
      useFactory: (sessions: AuthenticationSessionService) =>
        new KycCustomerSessionValidator(sessions),
    },
    {
      provide: KycCustomerVerificationService,
      inject: [
        DataSource,
        KycCustomerSessionValidator,
        KycProviderGovernanceService,
        KYC_PROVIDER_RUNTIME,
        ConfigService,
        KycTierPolicyService,
        KycTierEvidenceReader,
      ],
      useFactory: (
        db: DataSource,
        sessions: KycCustomerSessionValidator,
        governance: KycProviderGovernanceService,
        runtime: ProviderRuntime,
        config: ConfigService<Environment, true>,
        policies: KycTierPolicyService,
        reader: KycTierEvidenceReader,
      ) =>
        new KycCustomerVerificationService(
          db,
          sessions,
          governance,
          runtime.providers,
          customerKycConfigurationFromEnvironment({
            KYC_CUSTOMER_VERIFICATION_ENABLED: config.get('KYC_CUSTOMER_VERIFICATION_ENABLED', {
              infer: true,
            }),
            KYC_VERIFICATION_POLICY_JSON: config.get('KYC_VERIFICATION_POLICY_JSON', {
              infer: true,
            }),
            KYC_CONSENT_NOTICE_VERSION: config.get('KYC_CONSENT_NOTICE_VERSION', { infer: true }),
            KYC_CONSENT_NOTICE_TEXT: config.get('KYC_CONSENT_NOTICE_TEXT', { infer: true }),
            KYC_CONSENT_VALIDITY_SECONDS: config.get('KYC_CONSENT_VALIDITY_SECONDS', {
              infer: true,
            }),
            KYC_OWNERSHIP_KEY_BASE64: config.get('KYC_OWNERSHIP_KEY_BASE64', { infer: true }),
            KYC_OWNERSHIP_KEY_VERSION: config.get('KYC_OWNERSHIP_KEY_VERSION', { infer: true }),
          }),
          policies,
          reader,
        ),
    },
    CustomerEffectiveConfigurationService,
    {
      provide: KycTierTransitionService,
      inject: [
        DataSource,
        KycTierPolicyService,
        KycTierEvidenceReader,
        AuditService,
        AuthorizationService,
        AuthenticationSessionService,
        CustomerClassResolverService,
        CustomerTierDefaultClassService,
        CustomerEffectiveConfigurationService,
        InstitutionWorkforceScopeService,
      ],
      useFactory: (
        db: DataSource,
        policies: KycTierPolicyService,
        reader: KycTierEvidenceReader,
        audit: AuditService,
        auth: AuthorizationService,
        sessions: AuthenticationSessionService,
        classResolver: CustomerClassResolverService,
        tierDefaults: CustomerTierDefaultClassService,
        effectiveConfig: CustomerEffectiveConfigurationService,
        institutionScope: InstitutionWorkforceScopeService,
      ) =>
        new KycTierTransitionService(
          db,
          policies,
          reader,
          audit,
          auth,
          sessions,
          classResolver,
          tierDefaults,
          effectiveConfig,
        ).setInstitutionScope(institutionScope),
    },
    {
      provide: KycTierWorker,
      inject: [DataSource, KycTierTransitionService, KycTierPolicyService, ConfigService],
      useFactory: (
        db: DataSource,
        transitions: KycTierTransitionService,
        policies: KycTierPolicyService,
        config: ConfigService<Environment, true>,
      ) =>
        new KycTierWorker(db, transitions, policies, {
          enabled: config.get('KYC_TIER_WORKER_ENABLED', { infer: true }),
          pollIntervalMs: config.get('KYC_TIER_WORKER_POLL_INTERVAL_MS', { infer: true }),
        }),
    },
    {
      provide: KycTier3UpgradeService,
      inject: [
        DataSource,
        PrivilegedActionApprovalService,
        KycTierTransitionService,
        KycTierEvidenceReader,
      ],
      useFactory: (
        db: DataSource,
        approvals: PrivilegedActionApprovalService,
        transitions: KycTierTransitionService,
        reader: KycTierEvidenceReader,
      ) => new KycTier3UpgradeService(db, approvals, transitions, reader),
    },
    {
      provide: KycWorkforceReviewService,
      inject: [
        DataSource,
        AuthorizationService,
        KycTierEvidenceReader,
        KycProviderGovernanceService,
        PremblyCredentialGovernanceService,
        KycTierPolicyService,
        KycEvidenceLifetimePolicyService,
        InstitutionWorkforceScopeService,
      ],
      useFactory: (
        db: DataSource,
        auth: AuthorizationService,
        reader: KycTierEvidenceReader,
        providerGovernance: KycProviderGovernanceService,
        premblyCredentials: PremblyCredentialGovernanceService,
        policies: KycTierPolicyService,
        evidenceLifetimes: KycEvidenceLifetimePolicyService,
        institutionScope: InstitutionWorkforceScopeService,
      ) =>
        new KycWorkforceReviewService(
          db,
          auth,
          reader,
          providerGovernance,
          premblyCredentials,
          policies,
          evidenceLifetimes,
          institutionScope,
        ),
    },
    {
      provide: KycWorkforceVerificationService,
      inject: [
        DataSource,
        KycCustomerSessionValidator,
        AuthorizationService,
        InstitutionWorkforceScopeService,
        KycProviderGovernanceService,
        KYC_PROVIDER_RUNTIME,
        ConfigService,
        AuditService,
      ],
      useFactory: (
        db: DataSource,
        sessions: KycCustomerSessionValidator,
        auth: AuthorizationService,
        institutionScope: InstitutionWorkforceScopeService,
        governance: KycProviderGovernanceService,
        runtime: ProviderRuntime,
        config: ConfigService<Environment, true>,
        audit: AuditService,
      ) =>
        new KycWorkforceVerificationService(
          db,
          sessions,
          auth,
          institutionScope,
          governance,
          runtime.providers,
          customerKycConfigurationFromEnvironment({
            KYC_CUSTOMER_VERIFICATION_ENABLED: config.get('KYC_CUSTOMER_VERIFICATION_ENABLED', {
              infer: true,
            }),
            KYC_VERIFICATION_POLICY_JSON: config.get('KYC_VERIFICATION_POLICY_JSON', {
              infer: true,
            }),
            KYC_CONSENT_NOTICE_VERSION: config.get('KYC_CONSENT_NOTICE_VERSION', { infer: true }),
            KYC_CONSENT_NOTICE_TEXT: config.get('KYC_CONSENT_NOTICE_TEXT', { infer: true }),
            KYC_CONSENT_VALIDITY_SECONDS: config.get('KYC_CONSENT_VALIDITY_SECONDS', {
              infer: true,
            }),
            KYC_OWNERSHIP_KEY_BASE64: config.get('KYC_OWNERSHIP_KEY_BASE64', { infer: true }),
            KYC_OWNERSHIP_KEY_VERSION: config.get('KYC_OWNERSHIP_KEY_VERSION', { infer: true }),
          }),
          audit,
        ),
    },
  ],
  exports: [
    KycTierTransitionService,
    CustomerFinancialEligibilityService,
    KycTierEvidenceReader,
    KycProviderGovernanceService,
    KycCustomerVerificationService,
    KycWorkforceReviewService,
    CustomerEffectiveConfigurationService,
    KycWorkforceVerificationService,
    KycAddressVerificationService,
    KycEvidenceLifetimePolicyService,
    KycTier3UpgradeService,
  ],
})
export class KycTierModule {}
