import { z } from 'zod';

import { customerAuthenticationRateLimits } from '../customer-authentication/customer-authentication-rate-limit.config';
import { corsOriginsFromJson } from '../production/http-security';

const booleanFromEnvironment = z.enum(['true', 'false']).transform((value) => value === 'true');
const optionalEnvironmentString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().trim().min(1).max(255).optional(),
);
const optionalEnvironmentUrl = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().trim().url().max(2048).optional(),
);
const optionalEnvironmentHttpsUrl = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .trim()
    .url()
    .max(2048)
    .refine((value) => {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
    }, 'must be an HTTPS URL without embedded credentials')
    .optional(),
);
const optionalEnvironmentSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(16).max(512).optional(),
);
const optionalEnvironmentJson = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(2).max(65_535).optional(),
);
const optionalEnvironmentText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().trim().min(20).max(10_000).optional(),
);
const optionalPositiveMinorUnits = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{0,18}$/)
    .refine((value) => BigInt(value) <= 9_223_372_036_854_775_807n, {
      message: 'must fit in a PostgreSQL BIGINT',
    })
    .optional(),
);

export const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    APP_VERSION: z.string().trim().min(1).max(64).default('0.1.0'),
    API_VERSION: z.literal('v1').default('v1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    IDEMPOTENCY_RETENTION_SECONDS: z.coerce.number().int().min(60).max(31_536_000).default(86_400),
    OUTBOX_RETRY_DELAY_SECONDS: z.coerce.number().int().min(1).max(86_400).default(60),
    METRICS_RETENTION_SECONDS: z.coerce
      .number()
      .int()
      .min(3_600)
      .max(31_536_000)
      .default(2_592_000),
    // ARENA 12 — the two evidence datasets are floored at seven years, not merely defaulted there.
    // The CBN Framework and Guidelines on Mobile Money Services in Nigeria (July 2021) require
    // transaction records for seven years (§8.2(h), §11(e)) and the §17(d) receipt/summary log to be
    // archived for seven years and kept until any complaint is resolved. `min(220_752_000)` refuses a
    // shorter value at startup; `RetentionService` re-applies the same floor to any value that
    // arrives without going through this schema. `METRICS_RETENTION_SECONDS` and
    // `IDEMPOTENCY_RETENTION_SECONDS` are operational, not evidence, and keep their short windows.
    AUDIT_RETENTION_SECONDS: z.coerce
      .number()
      .int()
      .min(220_752_000)
      .max(315_360_000)
      .default(220_752_000),
    OUTBOX_RETENTION_SECONDS: z.coerce
      .number()
      .int()
      .min(220_752_000)
      .max(315_360_000)
      .default(220_752_000),
    BUILD_TIMESTAMP: z.string().trim().min(1).max(64).default('unknown'),
    SHUTDOWN_DRAIN_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(300).default(30),
    CASH_TO_CASH_EXPIRY_WORKER_ENABLED: booleanFromEnvironment.default(false),
    CASH_TO_CASH_EXPIRY_WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(3_600_000)
      .default(60_000),
    CASH_TO_CASH_EXPIRY_WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
    CASH_TO_CASH_EXPIRY_WORKER_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(10_000),
    CASH_TO_CASH_EXPIRY_SECONDS: z.coerce.number().int().min(60).max(31_536_000).default(604800),
    // No production value is assumed. Bounds prevent non-finite or unbounded authorization.
    WALLET_TRANSFER_QUOTE_TTL_SECONDS: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(1).max(86_400).optional(),
    ),
    // Optional public locator URL; included in beneficiary SMS only when configured.
    CASH_TO_CASH_LOCATOR_URL: optionalEnvironmentHttpsUrl,
    // Secure PoA uploads are inert unless explicitly enabled. Local disk/key-file storage is
    // development/test only; production requires S3-compatible storage and a managed keyring.
    POA_UPLOADS_ENABLED: booleanFromEnvironment.default(false),
    POA_MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).max(10_485_760).default(10_485_760),
    POA_STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    POA_LOCAL_STORAGE_ROOT: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .default('./data/private-poa/objects'),
    POA_ENCRYPTION_KEY_FILE: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .default('./data/private-poa/encryption.key'),
    POA_ENCRYPTION_KEYRING_JSON: optionalEnvironmentJson,
    POA_ENCRYPTION_ACTIVE_KEY_VERSION: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default('v1'),
    POA_CLAMAV_HOST: z.string().trim().min(1).max(255).default('127.0.0.1'),
    POA_CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
    POA_CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),
    POA_S3_BUCKET: optionalEnvironmentString,
    POA_S3_REGION: optionalEnvironmentString,
    POA_S3_ENDPOINT: optionalEnvironmentUrl,
    POA_S3_FORCE_PATH_STYLE: booleanFromEnvironment.default(false),
    // V1-COMMERCIAL-ACCOUNTING-IMPLEMENTATION-01 — approved-decision accounting configuration.
    // All optional; absence means the commercial accounting layer is inert (legacy evidence-only
    // posture). When enabled, treatment/timing must be explicit — the selected values are
    // evaluated at runtime and any decision requiring an absent treatment fails closed.
    COMMERCIAL_ACCOUNTING_ENABLED: booleanFromEnvironment.default(false),
    // Arena 12 — mandatory applicable limits for CUSTOMER-INITIATED outbound transfers
    // (Wallet→Bank and Wallet Transfer). When true, a customer payment is admitted only if an
    // applicable limit rule resolves; a missing profile OR a profile with no applicable rule is
    // refused before any financial write. Default false so this release changes NO production
    // behaviour until the rollout is approved: the alternative (fail-closed by default) would
    // refuse withdrawals and transfers for every customer whose profile is not yet authored.
    // Scope is deliberately narrow — inbound credits, agent admission and the agent money-movement
    // lanes are untouched by this flag, and so is the institution tier-ceiling rollout.
    CUSTOMER_OUTBOUND_LIMITS_REQUIRED: booleanFromEnvironment.default(false),
    // Shared customer daily outbound allowance across confirmed Wallet Transfer and
    // agent-assisted Wallet→Cash. This is an independent dark-by-default rollout gate; no
    // production cap is assumed or supplied until policy owners approve one.
    CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED: booleanFromEnvironment.default(false),
    CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR: optionalPositiveMinorUnits,
    // V1-GO-LIVE-01: these three fields must tolerate the empty-string value that the
    // shipped .env.example documents for the inert (disabled) posture. Without the same
    // empty-string-to-undefined preprocessing used by optionalEnvironmentString/Url/Secret
    // above, z.enum(...).optional() rejects "" as an invalid enum member (it is not
    // undefined), which made the canonical .env.example reference file fail
    // validateEnvironment() on every boot path (main.ts, data-source.ts, app.module.ts) —
    // a fresh deployer following the repo's own documented configuration could not start
    // the application, run migrations, or load the module tree at all.
    COMMERCIAL_ACCOUNTING_VAT_TREATMENT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['EXCLUSIVE_ADD_ON', 'INCLUSIVE_IN_FEE']).optional(),
    ),
    COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['EXPENSE_PAYABLE', 'AGENT_WALLET_NETTING', 'CONTRA_REVENUE']).optional(),
    ),
    COMMERCIAL_COMMISSION_RECOGNITION_TIMING: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['AT_COMPLETION', 'ACCRUE_NOW_SETTLE_LATER']).optional(),
    ),
    A2_WORKFORCE_ENABLED: booleanFromEnvironment.default(false),
    A2_WORKFORCE_OIDC_ISSUER: optionalEnvironmentUrl,
    A2_WORKFORCE_OIDC_JWKS_URI: optionalEnvironmentUrl,
    A2_WORKFORCE_OIDC_AUDIENCE: optionalEnvironmentString,
    A2_WORKFORCE_OIDC_CLIENT_ID: optionalEnvironmentString,
    A2_WORKFORCE_INTERNAL_AUDIENCE: optionalEnvironmentString,
    A2_WORKFORCE_SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).optional(),
    A2_BOOTSTRAP_ENABLED: booleanFromEnvironment.default(false),
    A2_BOOTSTRAP_ISSUER: optionalEnvironmentString,
    A2_BOOTSTRAP_AUDIENCE: optionalEnvironmentString,
    A2_BOOTSTRAP_JWKS_JSON: optionalEnvironmentJson,
    A2_BOOTSTRAP_ADMIN_SCOPES_JSON: optionalEnvironmentJson,
    A2_FINANCE_ROLES_JSON: optionalEnvironmentJson,
    A2_MAKER_CHECKER_RULES_JSON: optionalEnvironmentJson,
    // V1-SECURITY-SUPER-ADMIN-RECOVERY-01: structurally independent from the bootstrap
    // (A2_BOOTSTRAP_*) settings above — a separate enable flag, audience, and trusted-key set,
    // so the bootstrap ceremony and the SUPER_ADMIN recovery/revocation ceremony never share a
    // signing-key custody chain. See workforce-configuration.ts and
    // docs/deployment/V1-SUPER-ADMIN-RECOVERY-RUNBOOK-01.md.
    A2_RECOVERY_ENABLED: booleanFromEnvironment.default(false),
    A2_RECOVERY_AUDIENCE: optionalEnvironmentString,
    A2_RECOVERY_JWKS_JSON: optionalEnvironmentJson,
    A2_WORKFORCE_RATE_LIMITS_JSON: optionalEnvironmentJson,
    A2_TRUSTED_PROXY_ADDRESSES_JSON: optionalEnvironmentJson,
    // KYC tier reevaluation worker (Batch 2C). It polls, so tests must be able to switch it off:
    // an always-on background tick inside every suite's AppModule both races fixture setup and
    // keeps opening database transactions while the suite tears down. Defaults to ON outside
    // tests (unchanged production behaviour) and OFF under NODE_ENV=test; the explicit variable
    // always wins, so a test that exercises the worker can turn it back on deliberately.
    KYC_TIER_WORKER_ENABLED: booleanFromEnvironment.optional(),
    // Tier-bound transaction admissions stay blocked until institution policy and provider/evidence
    // approvals are complete and a deliberate operational rollout enables this gate.
    KYC_TIER_LIMIT_ENFORCEMENT_ENABLED: booleanFromEnvironment.default(false),
    KYC_TIER_WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(3_600_000)
      .default(30000),
    // Actual customer verification remains inert until an explicit operational policy, the
    // compliance-approved customer notice, secret references, provider contracts, and a separate
    // live-call release gate are all present. No rate/freshness values are seeded here.
    KYC_CUSTOMER_VERIFICATION_ENABLED: booleanFromEnvironment.default(false),
    KYC_VERIFICATION_POLICY_JSON: optionalEnvironmentJson,
    KYC_CONSENT_NOTICE_VERSION: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9._-]{1,64}$/)
        .optional(),
    ),
    KYC_CONSENT_NOTICE_TEXT: optionalEnvironmentText,
    KYC_CONSENT_VALIDITY_SECONDS: z.coerce.number().int().min(60).max(31_536_000).optional(),
    KYC_OWNERSHIP_KEY_BASE64: optionalEnvironmentString,
    KYC_OWNERSHIP_KEY_VERSION: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9._-]{1,64}$/)
        .optional(),
    ),
    KYC_PROVIDER_CONTRACTS_REVIEWED: booleanFromEnvironment.default(false),
    KYC_PROVIDER_LIVE_CALLS_ENABLED: booleanFromEnvironment.default(false),
    // Prembly uses separate, application-encrypted sandbox and production keys. These release
    // switches are independent of route approval and default closed.
    PREMBLY_SANDBOX_CALLS_ENABLED: booleanFromEnvironment.default(false),
    PREMBLY_PRODUCTION_RELEASE_ENABLED: booleanFromEnvironment.default(false),
    // Staging/test-only deterministic identity and address fixture registries. Both are refused at
    // startup and at transport resolution when NODE_ENV=production.
    PREMBLY_DETERMINISTIC_FIXTURES: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(2048).optional(),
    ),
    KYC_ADDRESS_DETERMINISTIC_FIXTURES: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(2048).optional(),
    ),
    KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: optionalEnvironmentJson,
    KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default('v1'),
    MONNIFY_VERIFICATION_ENABLED: booleanFromEnvironment.default(false),
    MONNIFY_API_KEY: optionalEnvironmentSecret,
    MONNIFY_SECRET_KEY: optionalEnvironmentSecret,
    // ---------------------------------------------------------------- banking (ARENA 3D)
    // Banking is its own enablement decision, separate from identity verification: enabling KYC
    // verification must never turn on money movement, and vice versa. Defaults to off so that
    // deploying this code cannot start a payment provider by itself.
    BANKING_ENABLED: booleanFromEnvironment.default(false),
    BANKING_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
    // Bank → Wallet is a separate enablement gate. Even with banking enabled and Monnify
    // registered, no inbound transfer is processed until this is explicitly true. Production
    // needs both flags AND a separately authorized live test.
    BANK_TO_WALLET_ENABLED: booleanFromEnvironment.default(false),
    BANK_TO_WALLET_PRODUCTION_ENABLED: booleanFromEnvironment.default(false),
    // Monnify contract code is not a secret, but it is provider-issued configuration.
    BANKING_MONNIFY_CONTRACT_CODE: optionalEnvironmentString,
    // Banking secrets are separate variables from the identity-verification ones on purpose: the two
    // integrations are different Monnify products with different commercial entitlements, and sharing
    // a credential would make one entitlement silently imply the other.
    BANKING_MONNIFY_API_KEY: optionalEnvironmentSecret,
    BANKING_MONNIFY_SECRET_KEY: optionalEnvironmentSecret,
    BANKING_MONNIFY_CLIENT_SECRET: optionalEnvironmentSecret,
    // Documented disbursement sourceAccountNumber (the Monnify disbursement wallet number). It is
    // provider-issued configuration, not a reserved account or a settlement bank account.
    BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER: optionalEnvironmentString,
    // Refund API activation is a separate Monnify entitlement. Defaults off; a governed return
    // decision remains an approval until the provider confirms the money was returned.
    BANK_TO_WALLET_RETURN_EXECUTION_ENABLED: booleanFromEnvironment.default(false),
    // Disables NEW banking intake. Committed obligations and their recovery continue.
    BANKING_INTAKE_DISABLED: booleanFromEnvironment.default(false),
    BANKING_DISPATCH_WORKER_ENABLED: booleanFromEnvironment.optional(),
    BANKING_DISPATCH_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(600_000).default(5_000),
    BANKING_DISPATCH_LEASE_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
    BANKING_DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(3),
    DOJAH_VERIFICATION_ENABLED: booleanFromEnvironment.default(false),
    DOJAH_VERIFICATION_ENV: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['production', 'sandbox']).optional(),
    ),
    DOJAH_SECRET_KEY: optionalEnvironmentSecret,
    DOJAH_APP_ID: optionalEnvironmentString,
    A5_PILOT_EMERGENCY_STOP: booleanFromEnvironment.default(false),
    A6_PARTNER_ENABLED: booleanFromEnvironment.default(false),
    A6_PARTNER_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
    A6_PARTNER_KEY: z.literal('NIBSS_NIP').default('NIBSS_NIP'),
    A6_PARTNER_CAPABILITY: z
      .literal('external.wallet.withdrawal.settlement')
      .default('external.wallet.withdrawal.settlement'),
    A6_PARTNER_OPERATION_TYPE: z
      .literal('OUTBOUND_BANK_SETTLEMENT')
      .default('OUTBOUND_BANK_SETTLEMENT'),
    A6_PARTNER_API_VERSION: z.string().trim().min(1).max(64).default('v1'),
    A6_PARTNER_ADAPTER_VERSION: z.string().trim().min(1).max(64).default('a6-adapter-1'),
    A6_PARTNER_SANDBOX_BASE_URL: optionalEnvironmentUrl,
    A6_PARTNER_PRODUCTION_BASE_URL: optionalEnvironmentUrl,
    A6_PARTNER_SANDBOX_CREDENTIAL_REFERENCE: optionalEnvironmentString,
    A6_PARTNER_PRODUCTION_CREDENTIAL_REFERENCE: optionalEnvironmentString,
    A6_PARTNER_SANDBOX_SIGNING_KEY_REFERENCE: optionalEnvironmentString,
    A6_PARTNER_PRODUCTION_SIGNING_KEY_REFERENCE: optionalEnvironmentString,
    A6_PARTNER_SIGNING_ALGORITHM: z.enum(['HMAC_SHA256', 'RSA_SHA256']).default('HMAC_SHA256'),
    A6_PARTNER_SANDBOX_CALLBACK_SECRET: optionalEnvironmentSecret,
    A6_PARTNER_PRODUCTION_CALLBACK_SECRET: optionalEnvironmentSecret,
    A6_PARTNER_CALLBACK_MAX_SKEW_SECONDS: z.coerce.number().int().min(30).max(3_600).default(300),
    A6_PARTNER_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(3),
    A6_PARTNER_CIRCUIT_OPEN_SECONDS: z.coerce.number().int().min(1).max(86_400).default(60),
    A6_PARTNER_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(10_000),
    A6_PARTNER_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(50).max(30_000).default(3_000),
    // Explicit HTTP hardening. Defaults reproduce the previous Fastify behaviour exactly:
    // 1 MiB body limit and no proxy trust. CORS stays disabled until explicit origins are listed.
    HTTP_BODY_LIMIT_BYTES: z.coerce.number().int().min(1_024).max(10_485_760).default(1_048_576),
    HTTP_TRUST_PROXY: booleanFromEnvironment.default(false),
    // JSON array of exact origins, for example ["https://admin.example.com"]. Never "*".
    HTTP_CORS_ORIGINS_JSON: optionalEnvironmentJson,
    // Security rate limits for POST /customers/:id/authenticate. See
    // src/customer-authentication/customer-authentication-rate-limit.config.ts for the defaults.
    CUSTOMER_AUTH_RATE_LIMITS_JSON: optionalEnvironmentJson,
    // Development-only workforce mock assertion token. Must stay false outside local acceptance
    // testing: production builds reject mock tokens regardless of this flag.
    A2_WORKFORCE_DEV_MOCK_ENABLED: booleanFromEnvironment.default(false),
    DB_HOST: z.string().trim().min(1),
    DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
    DB_NAME: z.string().trim().min(1),
    DB_USER: z.string().trim().min(1),
    DB_PASSWORD: z.string().min(1),
    DB_SSL: booleanFromEnvironment.default(false),
    DB_SSL_REJECT_UNAUTHORIZED: booleanFromEnvironment.default(true),
    // Optional connection-resilience controls. When unset the driver defaults apply unchanged.
    DB_POOL_MAX: z.coerce.number().int().min(1).max(1_000).optional(),
    DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(0).max(3_600_000).optional(),
    DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(0).max(600_000).optional(),
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).max(3_600_000).optional(),
    // ARENA 3 — separate credential for the protected checker-authority component. Optional at
    // startup (local/test may run single-role) but required by production readiness; the authority
    // login must not be the ordinary runtime login (verified against the live connection).
    PROTECTED_AUTHORITY_DB_USER: optionalEnvironmentString,
    PROTECTED_AUTHORITY_DB_PASSWORD: optionalEnvironmentSecret,
    PROTECTED_AUTHORITY_DB_HOST: optionalEnvironmentString,
    PROTECTED_AUTHORITY_DB_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    PROTECTED_AUTHORITY_DB_NAME: optionalEnvironmentString,
    // ARENA 3D Group 13 — disaster recovery and business continuity objectives.
    //
    // These are business decisions, and they are optional because no target has been agreed yet. The
    // readiness report distinguishes "not configured" from "not ready" precisely so that an unset value
    // is reported as a decision gap rather than silently defaulted to a plausible-looking number. A
    // guessed RPO reads like a commitment nobody made.
    //
    // RPO is the maximum acceptable data loss; RTO is the maximum acceptable outage. Both in seconds.
    RECOVERY_RPO_SECONDS: z.coerce.number().int().min(0).max(2_592_000).optional(),
    RECOVERY_RTO_SECONDS: z.coerce.number().int().min(0).max(2_592_000).optional(),
    RECOVERY_APPLICATION_RTO_SECONDS: z.coerce.number().int().min(0).max(2_592_000).optional(),
    RECOVERY_PROVIDER_CONNECTIVITY_RTO_SECONDS: z.coerce
      .number()
      .int()
      .min(0)
      .max(2_592_000)
      .optional(),
    // SMS-V1-01 — provider-neutral SMS production configuration.
    // Provider selection: 'console' (default, keeps dev/test provider-neutral), 'robase'
    // (env-supplied key), or 'managed' (governed DB-encrypted runtime configuration).
    NOTIFICATION_SMS_PROVIDER: z.enum(['console', 'robase', 'managed']).default('console'),
    // Optional comma-separated recipient allowlist (Nigerian mobile numbers in E.164 or local form).
    // When set, NormalizingSmsNotificationProvider rejects any SMS recipient not on this list
    // before calling the external SMS provider — isolating staging test delivery to owner numbers.
    NOTIFICATION_SMS_ALLOWED_RECIPIENTS: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(4096).optional(),
    ),
    // Robase verified contract: POST {base}/v1/sms/send with Bearer robe_* key (docs.robase.dev).
    ROBASE_API_BASE_URL: z.string().trim().url().max(2048).default('https://api.robase.dev'),
    ROBASE_API_KEY: optionalEnvironmentSecret,
    ROBASE_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(10_000),
    // Server-side AES-256-GCM encryption keys for governed provider credentials stored in PostgreSQL.
    NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON: optionalEnvironmentJson,
    NOTIFICATION_PROVIDER_ENCRYPTION_KEY: optionalEnvironmentString,
    NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default('v1'),
    // Independent, operator-provisioned HMAC keyring for exact credential approvals.
    // Absence is allowed at startup but external provider governance and use fail closed.
    NOTIFICATION_PROVIDER_BINDING_KEYRING_JSON: optionalEnvironmentJson,
    NOTIFICATION_PROVIDER_BINDING_ACTIVE_KEY_VERSION: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default('v1'),
    // Background delivery worker (provider-neutral). Disabled by default; enable per environment.
    NOTIFICATION_WORKER_ENABLED: booleanFromEnvironment.default(false),
    NOTIFICATION_WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(60_000)
      .default(5_000),
    NOTIFICATION_WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    // Bounded SMS retry semantics (delivery level, never reversed into finance).
    SMS_RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    SMS_RETRY_BASE_DELAY_SECONDS: z.coerce.number().int().min(5).max(86_400).default(60),
    // ARENA3-NOTIFICATION-EMAIL — provider-neutral EMAIL configuration (mirrors the SMS posture).
    // 'none' (default): email DARK — dispatcher generates no EMAIL intents, worker fails closed.
    // 'console': dev/test only (logs + in-memory; rejected in production by refinement below).
    // 'brevo': Brevo v3 Transactional Email API — requires BREVO_API_KEY (xkeysib- prefix) + NOTIFICATION_EMAIL_FROM.
    // 'resend': Resend HTTP API — requires RESEND_API_KEY (re_ prefix) + NOTIFICATION_EMAIL_FROM.
    // 'managed': governed DB-encrypted runtime configuration via Admin Web.
    NOTIFICATION_EMAIL_PROVIDER: z
      .enum(['none', 'console', 'brevo', 'resend', 'managed'])
      .default('none'),
    BREVO_API_BASE_URL: z.string().trim().url().max(2048).default('https://api.brevo.com'),
    BREVO_API_KEY: optionalEnvironmentSecret,
    BREVO_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
    RESEND_API_BASE_URL: z.string().trim().url().max(2048).default('https://api.resend.com'),
    RESEND_API_KEY: optionalEnvironmentSecret,
    RESEND_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
    // Verified sender identity, e.g. "notifications@monienaija.ng" or "MonieNaija <notifications@monienaija.ng>".
    NOTIFICATION_EMAIL_FROM: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(3).max(320).optional(),
    ),
    NOTIFICATION_EMAIL_FROM_NAME: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(120).optional(),
    ),
    NOTIFICATION_EMAIL_REPLY_TO: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(3).max(320).optional(),
    ),
  })
  .superRefine((config, context) => {
    if (
      config.CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED &&
      !config.CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR
    ) {
      context.addIssue({
        code: 'custom',
        path: ['CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR'],
        message:
          'A positive synthetic/approved cap is required when the shared daily allowance is enabled',
      });
    }
    if (config.NODE_ENV === 'production' && config.CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED) {
      context.addIssue({
        code: 'custom',
        path: ['CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED'],
        message:
          'The shared customer daily outbound allowance is not approved for production rollout',
      });
    }
    if (
      config.A6_PARTNER_SANDBOX_BASE_URL &&
      config.A6_PARTNER_PRODUCTION_BASE_URL &&
      config.A6_PARTNER_SANDBOX_BASE_URL === config.A6_PARTNER_PRODUCTION_BASE_URL
    ) {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_PRODUCTION_BASE_URL'],
        message: 'Sandbox and production partner endpoints must be different',
      });
    }

    if (config.A6_PARTNER_ENVIRONMENT === 'production' && config.NODE_ENV !== 'production') {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_ENVIRONMENT'],
        message: 'Production partner configuration requires NODE_ENV=production',
      });
    }

    // V1-RELEASE-01: a production deployment must never silently fall back to the
    // 'console' SMS provider. 'console' only ever writes the message (including live OTP
    // codes — see customer-registration.service.ts) to process stdout; it never reaches a
    // real phone. Because NOTIFICATION_SMS_PROVIDER defaults to 'console' and is absent from
    // the shipped .env.example, an operator who does not know this knob exists would deploy
    // a production instance that accepts registrations and logs in-progress OTPs in
    // plaintext to server logs while never actually delivering them — silently breaking the
    // core registration/login flow for every real customer with no error anywhere. Failing
    // configuration validation fast forces an explicit, informed choice of a real provider
    // for the production tier specifically; development/test/staging keep defaulting to
    // 'console' unchanged.
    if (
      config.NODE_ENV === 'production' &&
      config.NOTIFICATION_SMS_PROVIDER !== 'robase' &&
      config.NOTIFICATION_SMS_PROVIDER !== 'managed'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['NOTIFICATION_SMS_PROVIDER'],
        message:
          'A production deployment must set NOTIFICATION_SMS_PROVIDER=robase (with a valid ' +
          'ROBASE_API_KEY) or NOTIFICATION_SMS_PROVIDER=managed (governed DB-encrypted runtime ' +
          'configuration) — the default "console" provider never delivers real SMS and would ' +
          'silently break OTP-gated customer flows while logging live OTP codes to server stdout.',
      });
    }

    // SMS-V1-01: when the Robase provider is selected, credentials must be present at startup.
    // Safety property: fail configuration validation fast instead of silently degrading to no delivery.
    if (config.NOTIFICATION_SMS_PROVIDER === 'robase') {
      if (!config.ROBASE_API_KEY) {
        context.addIssue({
          code: 'custom',
          path: ['ROBASE_API_KEY'],
          message: 'ROBASE_API_KEY is required when NOTIFICATION_SMS_PROVIDER=robase',
        });
      } else if (!config.ROBASE_API_KEY.startsWith('robe_')) {
        context.addIssue({
          code: 'custom',
          path: ['ROBASE_API_KEY'],
          message: 'ROBASE_API_KEY must be a Robase live key (robe_ prefix, see docs.robase.dev)',
        });
      }
    }

    // Validate the independent Prembly credential keyring. It is deliberately separate from
    // notification-provider encryption; release switches fail configuration validation if enabled
    // without a usable key, while the default disabled posture remains bootable.
    let hasValidKycProviderEncryptionKey = false;
    if (config.KYC_PROVIDER_ENCRYPTION_KEYRING_JSON) {
      try {
        const parsed: unknown = JSON.parse(config.KYC_PROVIDER_ENCRYPTION_KEYRING_JSON);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new Error('KYC_PROVIDER_ENCRYPTION_KEYRING_JSON must be a JSON object');
        const entries = Object.entries(parsed as Record<string, unknown>);
        if (entries.length === 0)
          throw new Error('KYC_PROVIDER_ENCRYPTION_KEYRING_JSON must contain a key version');
        for (const [version, encoded] of entries) {
          const normalized = typeof encoded === 'string' ? encoded.trim() : '';
          const decoded = Buffer.from(normalized, 'base64');
          if (
            !/^[A-Za-z0-9._-]{1,64}$/.test(version) ||
            typeof encoded !== 'string' ||
            decoded.length !== 32 ||
            decoded.toString('base64') !== normalized
          )
            throw new Error(
              'Every KYC provider encryption key must be a versioned 32-byte base64 value',
            );
        }
        if (!(parsed as Record<string, unknown>)[config.KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION])
          throw new Error(
            'KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION is missing from the KYC keyring',
          );
        hasValidKycProviderEncryptionKey = true;
      } catch (error) {
        context.addIssue({
          code: 'custom',
          path: ['KYC_PROVIDER_ENCRYPTION_KEYRING_JSON'],
          message:
            error instanceof Error ? error.message : 'Invalid KYC provider encryption keyring',
        });
      }
    }
    if (
      (config.PREMBLY_SANDBOX_CALLS_ENABLED || config.PREMBLY_PRODUCTION_RELEASE_ENABLED) &&
      !hasValidKycProviderEncryptionKey
    ) {
      context.addIssue({
        code: 'custom',
        path: ['KYC_PROVIDER_ENCRYPTION_KEYRING_JSON'],
        message:
          'KYC_PROVIDER_ENCRYPTION_KEYRING_JSON is required when Prembly sandbox calls or production release is enabled',
      });
    }
    if (config.PREMBLY_PRODUCTION_RELEASE_ENABLED && config.NODE_ENV !== 'production') {
      context.addIssue({
        code: 'custom',
        path: ['PREMBLY_PRODUCTION_RELEASE_ENABLED'],
        message: 'Prembly production release requires NODE_ENV=production',
      });
    }
    if (config.NODE_ENV === 'production' && config.PREMBLY_DETERMINISTIC_FIXTURES) {
      context.addIssue({
        code: 'custom',
        path: ['PREMBLY_DETERMINISTIC_FIXTURES'],
        message:
          'PREMBLY_DETERMINISTIC_FIXTURES is restricted to non-production environments and is refused when NODE_ENV=production',
      });
    }
    if (config.NODE_ENV === 'production' && config.KYC_ADDRESS_DETERMINISTIC_FIXTURES) {
      context.addIssue({
        code: 'custom',
        path: ['KYC_ADDRESS_DETERMINISTIC_FIXTURES'],
        message:
          'KYC_ADDRESS_DETERMINISTIC_FIXTURES is restricted to non-production environments and is refused when NODE_ENV=production',
      });
    }
    if (config.NOTIFICATION_SMS_ALLOWED_RECIPIENTS) {
      const entries = config.NOTIFICATION_SMS_ALLOWED_RECIPIENTS.split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (entries.length === 0) {
        context.addIssue({
          code: 'custom',
          path: ['NOTIFICATION_SMS_ALLOWED_RECIPIENTS'],
          message:
            'NOTIFICATION_SMS_ALLOWED_RECIPIENTS must contain at least one valid Nigerian mobile number when set',
        });
      }
    }

    // Validate optional server-side AES-256-GCM keyring/key for governed provider secrets.
    let hasValidNotificationEncryptionKey = false;
    if (config.NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON) {
      try {
        const parsed = JSON.parse(config.NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON must be a JSON object');
        }
        const entries = Object.entries(parsed as Record<string, unknown>);
        if (entries.length === 0) {
          throw new Error(
            'NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON must contain at least one key version',
          );
        }
        for (const [version, encoded] of entries) {
          if (!/^[A-Za-z0-9._-]{1,64}$/.test(version) || typeof encoded !== 'string') {
            throw new Error(`Invalid notification encryption key entry for version "${version}"`);
          }
          const normalized = encoded.trim();
          const decoded = Buffer.from(normalized, 'base64');
          if (decoded.length !== 32 || decoded.toString('base64') !== normalized) {
            throw new Error(
              `Notification encryption key version "${version}" must decode to 32 bytes base64`,
            );
          }
        }
        if (
          !(parsed as Record<string, unknown>)[
            config.NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION
          ]
        ) {
          throw new Error(
            `NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION "${config.NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION}" is missing from NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON`,
          );
        }
        hasValidNotificationEncryptionKey = true;
      } catch (error) {
        context.addIssue({
          code: 'custom',
          path: ['NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON'],
          message:
            error instanceof Error
              ? error.message
              : 'Invalid NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON',
        });
      }
    } else if (config.NOTIFICATION_PROVIDER_ENCRYPTION_KEY) {
      const normalized = config.NOTIFICATION_PROVIDER_ENCRYPTION_KEY.trim();
      const decoded = Buffer.from(normalized, 'base64');
      if (decoded.length !== 32 || decoded.toString('base64') !== normalized) {
        context.addIssue({
          code: 'custom',
          path: ['NOTIFICATION_PROVIDER_ENCRYPTION_KEY'],
          message: 'NOTIFICATION_PROVIDER_ENCRYPTION_KEY must be a base64-encoded 32-byte key',
        });
      } else {
        hasValidNotificationEncryptionKey = true;
      }
    }

    if (
      (config.NOTIFICATION_SMS_PROVIDER === 'managed' ||
        config.NOTIFICATION_EMAIL_PROVIDER === 'managed') &&
      !hasValidNotificationEncryptionKey
    ) {
      context.addIssue({
        code: 'custom',
        path: ['NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON'],
        message:
          'NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON or NOTIFICATION_PROVIDER_ENCRYPTION_KEY is required when NOTIFICATION_SMS_PROVIDER=managed or NOTIFICATION_EMAIL_PROVIDER=managed',
      });
    }

    // ARENA3-NOTIFICATION-EMAIL: production must never run the console email adapter — it
    // writes full message bodies (potentially transaction details) to stdout and delivers
    // nothing. 'none' stays legal in production: email is a dark channel until operations
    // explicitly enable it (unlike SMS, no OTP-gated flow depends on email today).
    if (config.NODE_ENV === 'production' && config.NOTIFICATION_EMAIL_PROVIDER === 'console') {
      context.addIssue({
        code: 'custom',
        path: ['NOTIFICATION_EMAIL_PROVIDER'],
        message:
          'NOTIFICATION_EMAIL_PROVIDER=console is restricted to development/test — production ' +
          'must use "brevo", "resend", "managed", or "none" (email dark).',
      });
    }

    // Fail-fast credential validation when Brevo is selected via environment variables.
    if (config.NOTIFICATION_EMAIL_PROVIDER === 'brevo') {
      if (!config.BREVO_API_KEY) {
        context.addIssue({
          code: 'custom',
          path: ['BREVO_API_KEY'],
          message: 'BREVO_API_KEY is required when NOTIFICATION_EMAIL_PROVIDER=brevo',
        });
      } else if (config.BREVO_API_KEY.startsWith('xsmtpsib-')) {
        context.addIssue({
          code: 'custom',
          path: ['BREVO_API_KEY'],
          message:
            'BREVO_API_KEY appears to be an SMTP relay key (xsmtpsib- prefix); Brevo HTTP v3 transactional email requires a REST API key (xkeysib- prefix)',
        });
      } else if (!config.BREVO_API_KEY.startsWith('xkeysib-')) {
        context.addIssue({
          code: 'custom',
          path: ['BREVO_API_KEY'],
          message: 'BREVO_API_KEY must be a Brevo v3 REST API key (xkeysib- prefix)',
        });
      }
      if (!config.NOTIFICATION_EMAIL_FROM || !config.NOTIFICATION_EMAIL_FROM.includes('@')) {
        context.addIssue({
          code: 'custom',
          path: ['NOTIFICATION_EMAIL_FROM'],
          message:
            'NOTIFICATION_EMAIL_FROM (verified sender identity containing @) is required when ' +
            'NOTIFICATION_EMAIL_PROVIDER=brevo',
        });
      }
    }

    // ARENA3-NOTIFICATION-EMAIL: fail-fast credential validation when Resend is selected —
    // same safety property as the Robase refinement (never silently degrade to no delivery).
    if (config.NOTIFICATION_EMAIL_PROVIDER === 'resend') {
      if (!config.RESEND_API_KEY) {
        context.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: 'RESEND_API_KEY is required when NOTIFICATION_EMAIL_PROVIDER=resend',
        });
      } else if (!config.RESEND_API_KEY.startsWith('re_')) {
        context.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: 'RESEND_API_KEY must be a Resend live key (re_ prefix)',
        });
      }
      if (!config.NOTIFICATION_EMAIL_FROM || !config.NOTIFICATION_EMAIL_FROM.includes('@')) {
        context.addIssue({
          code: 'custom',
          path: ['NOTIFICATION_EMAIL_FROM'],
          message:
            'NOTIFICATION_EMAIL_FROM (verified sender identity containing @) is required when ' +
            'NOTIFICATION_EMAIL_PROVIDER=resend',
        });
      }
    }
    if (config.NOTIFICATION_EMAIL_REPLY_TO && !config.NOTIFICATION_EMAIL_REPLY_TO.includes('@')) {
      context.addIssue({
        code: 'custom',
        path: ['NOTIFICATION_EMAIL_REPLY_TO'],
        message: 'NOTIFICATION_EMAIL_REPLY_TO must contain a valid reply address (@)',
      });
    }

    if (config.POA_UPLOADS_ENABLED) {
      if (
        config.POA_STORAGE_PROVIDER === 'local' &&
        !['development', 'test'].includes(config.NODE_ENV)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['POA_STORAGE_PROVIDER'],
          message: 'The local Proof of Address storage adapter is restricted to development/test',
        });
      }
      if (config.POA_STORAGE_PROVIDER === 's3') {
        if (!config.POA_S3_BUCKET || !config.POA_S3_REGION) {
          context.addIssue({
            code: 'custom',
            path: ['POA_S3_BUCKET'],
            message: 'POA_S3_BUCKET and POA_S3_REGION are required when S3 storage is enabled',
          });
        }
        if (!config.POA_ENCRYPTION_KEYRING_JSON) {
          context.addIssue({
            code: 'custom',
            path: ['POA_ENCRYPTION_KEYRING_JSON'],
            message: 'An operator-managed POA_ENCRYPTION_KEYRING_JSON is required for S3 storage',
          });
        }
      }
      if (config.NODE_ENV === 'production' && config.POA_STORAGE_PROVIDER !== 's3') {
        context.addIssue({
          code: 'custom',
          path: ['POA_STORAGE_PROVIDER'],
          message: 'Production Proof of Address uploads require the S3-compatible storage adapter',
        });
      }
      if (config.POA_STORAGE_PROVIDER === 'local' && config.POA_ENCRYPTION_KEYRING_JSON) {
        context.addIssue({
          code: 'custom',
          path: ['POA_ENCRYPTION_KEYRING_JSON'],
          message:
            'Use the persistent local key file with the development-only local storage adapter',
        });
      }
      if (config.POA_ENCRYPTION_KEYRING_JSON) {
        try {
          const keyring: unknown = JSON.parse(config.POA_ENCRYPTION_KEYRING_JSON);
          if (!keyring || typeof keyring !== 'object' || Array.isArray(keyring)) {
            throw new Error('not a key map');
          }
          const entries = Object.entries(keyring as Record<string, unknown>);
          if (!entries.some(([version]) => version === config.POA_ENCRYPTION_ACTIVE_KEY_VERSION)) {
            context.addIssue({
              code: 'custom',
              path: ['POA_ENCRYPTION_ACTIVE_KEY_VERSION'],
              message:
                'The active Proof of Address encryption-key version must exist in the keyring',
            });
          }
          for (const [version, encodedKey] of entries) {
            const decoded =
              typeof encodedKey === 'string' ? Buffer.from(encodedKey, 'base64') : Buffer.alloc(0);
            if (
              !/^[A-Za-z0-9._-]{1,64}$/.test(version) ||
              decoded.length !== 32 ||
              decoded.toString('base64') !== encodedKey
            ) {
              context.addIssue({
                code: 'custom',
                path: ['POA_ENCRYPTION_KEYRING_JSON'],
                message:
                  'Every Proof of Address keyring entry must be a versioned, 32-byte base64 key',
              });
              break;
            }
          }
        } catch {
          context.addIssue({
            code: 'custom',
            path: ['POA_ENCRYPTION_KEYRING_JSON'],
            message: 'POA_ENCRYPTION_KEYRING_JSON must be a JSON object of versioned base64 keys',
          });
        }
      }
    }

    if (!config.A6_PARTNER_ENABLED) return;

    const endpoint =
      config.A6_PARTNER_ENVIRONMENT === 'sandbox'
        ? config.A6_PARTNER_SANDBOX_BASE_URL
        : config.A6_PARTNER_PRODUCTION_BASE_URL;
    const credentialReference =
      config.A6_PARTNER_ENVIRONMENT === 'sandbox'
        ? config.A6_PARTNER_SANDBOX_CREDENTIAL_REFERENCE
        : config.A6_PARTNER_PRODUCTION_CREDENTIAL_REFERENCE;
    const signingKeyReference =
      config.A6_PARTNER_ENVIRONMENT === 'sandbox'
        ? config.A6_PARTNER_SANDBOX_SIGNING_KEY_REFERENCE
        : config.A6_PARTNER_PRODUCTION_SIGNING_KEY_REFERENCE;
    const callbackSecret =
      config.A6_PARTNER_ENVIRONMENT === 'sandbox'
        ? config.A6_PARTNER_SANDBOX_CALLBACK_SECRET
        : config.A6_PARTNER_PRODUCTION_CALLBACK_SECRET;

    if (!endpoint) {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_ENVIRONMENT'],
        message: 'The selected A6 partner environment requires a dedicated endpoint',
      });
    }
    if (!credentialReference) {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_ENVIRONMENT'],
        message: 'The selected A6 partner environment requires a credential reference',
      });
    }
    if (!signingKeyReference) {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_ENVIRONMENT'],
        message: 'The selected A6 partner environment requires a signing-key reference',
      });
    }
    if (!callbackSecret) {
      context.addIssue({
        code: 'custom',
        path: ['A6_PARTNER_ENVIRONMENT'],
        message: 'The selected A6 partner environment requires a callback secret',
      });
    }
  })
  .superRefine((config, context) => {
    // Security controls must fail closed: an unreadable configuration is an error, never a
    // silent "no control" state.
    try {
      corsOriginsFromJson(config.HTTP_CORS_ORIGINS_JSON);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        path: ['HTTP_CORS_ORIGINS_JSON'],
        message: error instanceof Error ? error.message : 'invalid CORS configuration',
      });
    }
    try {
      customerAuthenticationRateLimits(config.CUSTOMER_AUTH_RATE_LIMITS_JSON);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        path: ['CUSTOMER_AUTH_RATE_LIMITS_JSON'],
        message: error instanceof Error ? error.message : 'invalid rate-limit configuration',
      });
    }

    // The workforce development mock assertion path was removed from the authentication services:
    // no environment can mint a workforce principal from a mock token any more. The flag is kept
    // only so that enabling it fails loudly instead of silently doing nothing.
    if (config.A2_WORKFORCE_DEV_MOCK_ENABLED) {
      context.addIssue({
        code: 'custom',
        path: ['A2_WORKFORCE_DEV_MOCK_ENABLED'],
        message:
          'The workforce development mock assertion path was removed; A2_WORKFORCE_DEV_MOCK_ENABLED must not be enabled in any environment',
      });
    }

    // Production must never start with a placeholder or trivially weak secret. Development and
    // test profiles keep accepting the documented local-only values so local setup is unchanged.
    if (config.NODE_ENV !== 'production') return;
    for (const [field, value] of [
      ['DB_PASSWORD', config.DB_PASSWORD],
      ['PROTECTED_AUTHORITY_DB_PASSWORD', config.PROTECTED_AUTHORITY_DB_PASSWORD],
      ['KYC_OWNERSHIP_KEY_BASE64', config.KYC_OWNERSHIP_KEY_BASE64],
      ['MONNIFY_API_KEY', config.MONNIFY_API_KEY],
      ['MONNIFY_SECRET_KEY', config.MONNIFY_SECRET_KEY],
      ['DOJAH_SECRET_KEY', config.DOJAH_SECRET_KEY],
      ['A6_PARTNER_SANDBOX_CALLBACK_SECRET', config.A6_PARTNER_SANDBOX_CALLBACK_SECRET],
      ['A6_PARTNER_PRODUCTION_CALLBACK_SECRET', config.A6_PARTNER_PRODUCTION_CALLBACK_SECRET],
    ] as const) {
      if (value === undefined) continue;
      const issue = productionSecretIssue(value);
      if (issue) {
        context.addIssue({ code: 'custom', path: [field], message: issue });
      }
    }
  });

export type Environment = z.infer<typeof environmentSchema>;

const PLACEHOLDER_SECRETS = new Set([
  'change-me-local-only',
  'change-me',
  'changeme',
  'change_me',
  'replace-me',
  'placeholder',
  'password',
  'password1',
  'postgres',
  'admin',
  'secret',
  'monienaija',
  'example',
  'test',
  'local',
  'local-only',
]);

const PLACEHOLDER_SECRET_PREFIXES = [
  'change-me',
  'changeme',
  'replace-me',
  'placeholder',
  'your-',
  'your_',
  'example-',
  'example_',
  'dummy',
  'todo',
  'xxx',
];

const MINIMUM_PRODUCTION_SECRET_LENGTH = 16;

/**
 * Rejects placeholder or trivially weak secrets in the production profile. The check is
 * intentionally conservative: exact placeholder values, documented placeholder prefixes, a minimum
 * length and single-character repetition. Nothing here inspects or logs the secret value.
 */
function productionSecretIssue(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  if (
    PLACEHOLDER_SECRETS.has(normalized) ||
    PLACEHOLDER_SECRET_PREFIXES.some((p) => normalized.startsWith(p))
  ) {
    return 'Placeholder secrets are not accepted when NODE_ENV=production';
  }
  if (value.length < MINIMUM_PRODUCTION_SECRET_LENGTH) {
    return `Secrets must contain at least ${MINIMUM_PRODUCTION_SECRET_LENGTH} characters when NODE_ENV=production`;
  }
  if (/^(.)\1+$/.test(value)) {
    return 'Repeated-character secrets are not accepted when NODE_ENV=production';
  }
  return null;
}

export function validateEnvironment(config: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(config);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}
