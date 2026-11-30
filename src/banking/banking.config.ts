import type { Logger } from '@nestjs/common';

import { BankingProviderRegistry } from './banking-provider.registry';
import { MonnifyProvider, type MonnifyCredentialSource } from './monnify/monnify.provider';
import {
  createMonnifyHttpClient,
  isDeterministicMonnifyTransportEnabled,
  type MonnifyHttpClient,
} from './monnify/monnify.http';

/**
 * Banking provider registration, and the deliberate absence of one.
 *
 * A provider is registered only when every fact needed to construct it is present. There is no
 * placeholder adapter, no "succeed everything in test" provider and no default that looks functional.
 * If the configuration is incomplete the registry stays empty, `find()` returns undefined, and every
 * admission check refuses — which is the correct behaviour, and observable rather than silent.
 *
 * Commercial entitlement is deliberately not a registration condition: it cannot be verified from
 * inside this process, so it is reported as UNKNOWN by the readiness service rather than being
 * asserted here.
 */
export interface BankingRuntimeConfiguration {
  readonly enabled: boolean;
  readonly environment: 'sandbox' | 'production';
  readonly contractCode?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly secretKey?: string | undefined;
  readonly disbursementSourceAccountNumber?: string | undefined;
  readonly refundsEnabled?: boolean | undefined;
  /**
   * Governed credential source consulted per call. When present, registration no longer depends on
   * static secrets being configured — an approved profile in the Admin Web can supply them, and the
   * adapter picks up a change on its next request without a restart.
   */
  readonly credentials?: MonnifyCredentialSource | undefined;
  /**
   * Transport override, consulted only by `resolveMonnifyTransport` below.
   *
   * This is NOT configuration. It exists so an acceptance run can prove the adapter hierarchy
   * end to end (real HTTP to the app, real approval, real envelope decryption) while answering the
   * *provider* deterministically, because the sandbox host is unreachable from CI. Nothing binds it
   * from an environment variable, so no deployment can accidentally substitute a transport.
   */
  readonly transport?: MonnifyHttpClient | undefined;
}

/**
 * Chooses the transport for the Monnify adapter.
 *
 * There is exactly one supported override, and it is guarded rather than merely convenient:
 * `BANKING_DETERMINISTIC_PROVIDER_TRANSPORT` must be `'deterministic-canned-responses'` AND the
 * process must be a test or development process. Outside that, a configured transport is *refused*
 * (the registry is not built) rather than silently ignored — a request to inject a transport into a
 * process that moves money should be loud, not quietly downgraded to a real provider call.
 */
export function resolveMonnifyTransport(
  config: BankingRuntimeConfiguration,
  environment: 'sandbox' | 'production',
): { ok: true; transport: MonnifyHttpClient } | { ok: false; reason: string } {
  if (config.transport === undefined) {
    return { ok: true, transport: createMonnifyHttpClient({ environment }) };
  }
  if (!isDeterministicMonnifyTransportEnabled()) {
    return {
      ok: false,
      reason:
        'a provider transport was supplied but deterministic transport is not enabled ' +
        '(set BANKING_DETERMINISTIC_PROVIDER_TRANSPORT=deterministic-canned-responses in a test or ' +
        'development process)',
    };
  }
  return { ok: true, transport: config.transport };
}

export interface BankingRegistrationResult {
  readonly registry: BankingProviderRegistry;
  readonly registered: readonly string[];
  readonly skipped: readonly { provider: string; reason: string }[];
}

export function buildBankingRegistry(
  config: BankingRuntimeConfiguration,
  logger: Logger,
): BankingRegistrationResult {
  const registry = new BankingProviderRegistry();
  const registered: string[] = [];
  const skipped: { provider: string; reason: string }[] = [];

  if (!config.enabled) {
    // Consistent with MONNIFY_VERIFICATION_ENABLED's existing default of false: enabling a payment
    // provider is an operational decision, never an accident of deployment.
    skipped.push({ provider: 'MONNIFY', reason: 'banking integration disabled by configuration' });
    return { registry, registered, skipped };
  }

  // With a governed credential source, static secrets are optional: the approved profile is the
  // source of truth and the adapter refuses locally until one exists. Without one, behaviour is
  // unchanged — incomplete configuration means no registration rather than a half-built adapter.
  const needsStaticSecrets = config.credentials === undefined;
  const missing: string[] = [];
  if (needsStaticSecrets && !config.contractCode) missing.push('contractCode');
  if (needsStaticSecrets && !config.apiKey) missing.push('apiKey');
  if (needsStaticSecrets && !config.secretKey) missing.push('secretKey');
  if (missing.length > 0) {
    // Names only, never values: a log line that lists which secrets are absent is useful; one that
    // echoes a partially-correct value is a leak.
    skipped.push({ provider: 'MONNIFY', reason: `missing configuration: ${missing.join(', ')}` });
    return { registry, registered, skipped };
  }

  const transport = resolveMonnifyTransport(config, config.environment);
  if (!transport.ok) {
    // Fail closed and say why. Registering with a real transport here would turn a misconfigured
    // test into a live provider call.
    skipped.push({ provider: 'MONNIFY', reason: transport.reason });
    return { registry, registered, skipped };
  }

  registry.register(
    new MonnifyProvider({
      environment: config.environment,
      ...(config.credentials
        ? { credentials: config.credentials }
        : {
            contractCode: config.contractCode,
            apiKey: config.apiKey,
            secretKey: config.secretKey,
          }),
      disbursementSourceAccountNumber: config.disbursementSourceAccountNumber,
      refundsEnabled: config.refundsEnabled === true,
      http: transport.transport,
    }),
  );
  registered.push('MONNIFY');
  logger.log(`Banking provider MONNIFY registered in ${config.environment}`);
  for (const entry of skipped) {
    logger.warn(`Banking provider ${entry.provider} not registered: ${entry.reason}`);
  }
  return { registry, registered, skipped };
}
