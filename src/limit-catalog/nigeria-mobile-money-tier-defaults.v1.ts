export const NIGERIA_MOBILE_MONEY_DEFAULTS_CREATED_BY = 'nigeria-mmo-proposed-reference-v1';

/**
 * A versioned, source-backed reference proposal. This is NOT an institution policy and is never
 * turned into an assignable limit profile by the seed. No institution mapping, limit assignment,
 * approval, or runtime activation is created here.
 *
 * CBN source values are copied from the 2017 mobile-money-wallet circular and reaffirmed in the
 * July 2021 Mobile Money Services Guidelines (daily cumulative outflow). Production licensing /
 * sponsor applicability to MonieNaija is not confirmed. Product routes below are code-traced
 * candidates only; they are not a regulator-approved scope decision.
 */
export const NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1 = {
  templateCode: 'NG_MMO_CBN_2021_TIER_LIMITS_V1_PROPOSED',
  version: 1,
  status: 'PROPOSED',
  jurisdiction: 'NG',
  currency: 'NGN',
  monetaryUnit: 'minor',
  source: {
    authority: 'Central Bank of Nigeria',
    circular: {
      reference: 'BPS/DIR/GEN/CIR/04/007',
      title:
        'Review of Daily Mobile Money Wallet Transaction and Balance Limit and Bank Verification Numbers (BVN) Requirement for Mobile Money Wallet Holders',
      date: '2017-09-07',
      publishedDate: '2017-09-11',
      url: 'https://www.cbn.gov.ng/Out/2017/BPSD/Review%20of%20Daily%20MM%20Wallet%20Transaction%20&%20BVN%20Requirement%20for%20Mobile%20Money%20Wallet%20Holders.pdf',
    },
    reaffirmingGuidelines: {
      title: 'Framework and Guidelines on Mobile Money Services in Nigeria',
      date: '2021-07',
      section: 'Guidelines section 16.0, KYC and Customer Due Diligence Requirements',
      outflowDefinition: 'Daily cumulative transaction limit (Outflow)',
      url: 'https://www.cbn.gov.ng/Out/2021/CCD/Framework%20and%20Guidelines%20on%20Mobile%20Money%20Services%20in%20Nigeria%20-%20July%202021.pdf',
    },
    listingUrl: 'https://www.cbn.gov.ng/Documents/BODcirculars.asp',
  },
  scope: {
    productLicensingConfirmed: false,
    statement:
      'Mobile-money-wallet-specific reference values only. MonieNaija licensing and sponsor arrangements are unconfirmed; this is not a generic wallet, bank-transfer, or eNaira policy.',
  },
  tiers: [
    {
      tier: 'LEVEL_1',
      label: 'Tier 1',
      dailyCumulativeOutflowMinor: '5000000',
      cumulativeBalanceMinor: '30000000',
      balanceUnlimited: false,
    },
    {
      tier: 'LEVEL_2',
      label: 'Tier 2',
      dailyCumulativeOutflowMinor: '20000000',
      cumulativeBalanceMinor: '50000000',
      balanceUnlimited: false,
    },
    {
      tier: 'LEVEL_3',
      label: 'Tier 3',
      dailyCumulativeOutflowMinor: '500000000',
      cumulativeBalanceMinor: null,
      balanceUnlimited: true,
    },
  ],
  customerWalletDebitRoutes: [
    {
      product: 'WALLET_TRANSFER',
      movement: 'Customer-to-customer transfer: source customer wallet is debited.',
      codeEvidence: [
        'src/transfer/transfer-participant-limit.ts',
        'src/transfer/transfer.service.ts',
      ],
      testEvidence: [
        'test/v1-limit-04-limit-runtime.integration.spec.ts',
        'test/v1-limit-05-flow-matrix.integration.spec.ts',
      ],
      proposedTreatment:
        'Daily outflow candidate; recipient credit also needs a balance-ceiling check.',
      decisionRequired:
        'Confirm this route belongs to the sponsored/regulated mobile-money wallet and participates in a shared wallet-wide daily counter.',
    },
    {
      product: 'WALLET_TO_BANK',
      movement:
        'Customer wallet-to-bank commitment: customer wallet is debited for the outbound transfer.',
      codeEvidence: [
        'src/financial-commitment/financial-commitment.service.ts',
        'src/product-catalog/banking-product-identities.ts',
      ],
      testEvidence: [
        'test/v1-bank-direction-preview-runtime-parity.integration.spec.ts',
        'test/financial-commitment-initiation.integration.spec.ts',
      ],
      proposedTreatment:
        'Daily outflow candidate; keep the existing canonical product and legacy aliases unchanged.',
      decisionRequired:
        'Confirm bank withdrawals count as mobile-money-wallet outflow under the eventual licence/sponsor arrangement and share the same daily counter.',
      aliases: ['WITHDRAWAL', 'EXTERNAL_BANK_TRANSFER'],
    },
    {
      product: 'WALLET_TO_CASH',
      movement: 'Agent cash-out: customer wallet is debited and the agent wallet is credited.',
      codeEvidence: [
        'src/agent/agent-cash-out.service.ts',
        'src/agent/agent-financial-execution.service.ts',
      ],
      testEvidence: [
        'test/v1-limit-05-flow-matrix.integration.spec.ts',
        'test/v1-commercial-decision-03b-wallet-to-cash-snapshot.integration.spec.ts',
      ],
      proposedTreatment: 'Daily outflow candidate.',
      decisionRequired:
        'Confirm agent cash-out is within the applicable mobile-money outflow scope and shares the wallet-wide daily counter.',
    },
  ],
  customerWalletCreditRoutes: [
    {
      product: 'WALLET_TRANSFER',
      movement: 'Recipient side of customer-to-customer transfer; customer wallet is credited.',
      codeEvidence: ['src/transfer/transfer.service.ts'],
      policyTreatment: 'Cumulative balance ceiling candidate; not a daily outflow.',
    },
    {
      product: 'CASH_TO_WALLET',
      movement: 'Agent cash-in; customer wallet is credited.',
      codeEvidence: [
        'src/agent/agent-cash-in.service.ts',
        'src/agent/agent-financial-execution.service.ts',
      ],
      policyTreatment: 'Cumulative balance ceiling candidate; not a daily outflow.',
    },
    {
      product: 'CASH_TO_CASH',
      movement:
        'A customer wallet-mode claim credits the customer; initiation debits the agent, not the customer.',
      codeEvidence: [
        'src/agent/agent-cash-to-cash.service.ts',
        'src/agent/agent-cash-to-cash-claim.service.ts',
      ],
      policyTreatment:
        'Cumulative balance ceiling candidate only for a wallet-mode customer claim.',
    },
    {
      product: 'CUSTOMER_FUNDING',
      movement:
        'Approved finance funding credits a customer wallet; the settlement account is debited.',
      codeEvidence: ['src/customer-funding/customer-funding.service.ts'],
      policyTreatment: 'Cumulative balance ceiling candidate; not a daily outflow.',
    },
    {
      product: 'BANK_TO_WALLET',
      movement:
        'The bank-to-wallet / virtual-account inbound path enforces the customer incoming limit when used.',
      codeEvidence: [
        'src/banking/bank-to-wallet.service.ts',
        'src/virtual-account/inbound-funding.service.ts',
        'src/product-catalog/product-catalog.seed.ts',
      ],
      policyTreatment:
        'Future balance-ceiling candidate only after the separate inbound credit authority is approved; product is currently disabled in the catalogue.',
    },
  ],
  openDecisions: [
    'Confirm product applicability with the eventual CBN-licensed MMO/sponsor; the code product names do not establish regulatory scope.',
    'Decide whether all three identified customer-debit routes count toward one wallet-wide daily cumulative outflow. Current limit usage keys are product-specific, so separate DAILY_AMOUNT rules do not aggregate across routes.',
    'Confirm treatment of wallet-to-bank withdrawals and agent cash-out in the regulated wallet scope.',
    'Approve the reset boundary/timezone and handling of fees, reversals, and returned wallet-to-bank transfers before activation.',
    'No eNaira values are included; the eNaira table is a different product-specific regime.',
  ],
  safety: {
    noInstitutionPolicy: true,
    noLimitAssignments: true,
    noProductionProductMappingChanges: true,
    productionRuntimeActivationDefault: false,
    recordKind:
      'Unassignable reference template. Use separately approved, institution-specific profiles in the maker/checker workflow.',
  },
} as const;

export type NigeriaMobileMoneyTierV1 =
  (typeof NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1.tiers)[number]['tier'];
