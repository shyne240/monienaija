import type { EnforceInput } from '../limit-catalog/limit-enforcement.service';
import type { TransferParticipant } from './transfer-participant';

/** Build admission only from a participant resolved from a locked wallet and domain records. */
export function transferParticipantLimitInput(
  participant: TransferParticipant,
  facts: {
    direction: 'OUTGOING' | 'INCOMING';
    amountMinor: string;
    currency: string;
    idempotencyKey: string;
    requestHash: string;
    correlationId: string;
    now: Date;
    /**
     * Arena 12 — REQUIRE an applicable limit for a customer-initiated outbound transfer.
     *
     * Passed by `TransferService` only when `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` is on (outgoing
     * source leg) and only for a CUSTOMER participant. Agent legs keep their existing
     * `strictConfiguredRules`, and the recipient's INCOMING leg is deliberately out of scope for
     * this change: the requirement is on the payer who initiates the payment, not on a customer
     * who is being paid.
     */
    requireApplicableLimit?: boolean;
  },
): EnforceInput {
  return {
    principalType: participant.type,
    principalId: participant.id,
    agentClassId: participant.agentClassId,
    product: 'WALLET_TRANSFER',
    currency: facts.currency,
    direction: facts.direction,
    channel: null,
    amountMinor: facts.amountMinor,
    idempotencyKey: facts.idempotencyKey,
    requestHash: facts.requestHash,
    correlationId: facts.correlationId,
    now: facts.now,
    walletLedgerAccountId: participant.wallet.ledgerAccountId,
    principalWalletCustomerId: participant.id,
    requireConfiguration: true,
    // Agent assignment rules are explicitly strict, without pretending an agent has a customer
    // KYC tier. Customer tier admission retains the established rollout contract.
    strictConfiguredRules: participant.type === 'AGENT',
    requireKycTierPolicy: participant.type === 'CUSTOMER',
    ...(facts.requireApplicableLimit === true && participant.type === 'CUSTOMER'
      ? { requireApplicableLimit: true }
      : {}),
    institutionId: participant.wallet.institutionId,
    serviceClass: null,
  };
}
