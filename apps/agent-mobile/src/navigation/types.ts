import type {
  ResolvedRecipientView,
  ResolvedCustomerRecipientView,
  AgentCashInResult,
  AgentCashOutResult,
  SafeCashToCashResult,
  AgentCashToCashClaimResult,
  AgentHistoryType,
  SupportTicketCategory,
} from '../services/agent-api';

export type RootStackParamList = {
  // Unauthenticated screens
  Splash: undefined;
  Login: undefined;
  RotateCredential: undefined;

  // Authenticated screens (foundation placeholders per spec §8)
  Home: undefined;
  SendMoney: undefined;
  Account: undefined;
  /**
   * A081–A083: approved Account sub-screens. Each is a destination for content that already
   * existed on the Account page; none of them introduces a new write, route or permission.
   */
  AccountContactDetails: undefined;
  AccountServicesLimits: undefined;
  AccountOutletsTerminals: undefined;
  /**
   * ARENA 3D: the bank account an agent's float arrives in, backed by
   * GET/POST /agents/me/banking/funding-account.
   */
  FundingAccount: undefined;
  Transactions: undefined;
  History: undefined;

  // Transaction PIN Management (V1-AGENT-MOBILE-10). PINs NEVER travel in params.
  TransactionPinManage: undefined;
  SetTransactionPin: {
    mode: 'CREATE' | 'ROTATE';
  };

  // Agent Support UI (V1-AGENT-MOBILE-11)
  Support: undefined;
  CreateSupportTicket:
    | {
        prefillCategory?: SupportTicketCategory;
        prefillDescription?: string;
        relatedTransferId?: string;
        fundingRequestId?: string;
      }
    | undefined;
  SupportTicketDetail: {
    ticketId: string;
  };

  // Agent Cash→Wallet (V1-AGENT-MOBILE-04). PIN NEVER travels in params.
  CashToWallet: undefined;
  CashToWalletAmount: {
    recipient: ResolvedRecipientView;
    amountMinor?: string;
  };
  CashToWalletConfirm: {
    recipient: ResolvedRecipientView;
    amountMinor: string;
    idempotencyKey: string;
  };
  CashToWalletSuccess: {
    result: AgentCashInResult;
    amountMinor: string;
    recipientName?: string;
  };

  // Agent Cash→Cash (V1-AGENT-MOBILE-07 + ARENA 1 6-digit locator contract). PIN and transferCode NEVER travel in params.
  CashToCash: undefined;
  CashToCashAmount: {
    senderPhone: string;
    beneficiaryPhone: string;
    resolvedBeneficiary?: { phone: string; display: string };
    amountMinor?: string;
  };
  CashToCashConfirm: {
    senderPhone: string;
    beneficiaryPhone: string;
    resolvedBeneficiary?: { phone: string; display: string };
    amountMinor: string;
    idempotencyKey: string;
  };
  CashToCashSuccess: {
    result: SafeCashToCashResult;
    amountMinor: string;
  };

  // Agent Wallet→Cash Method 1 (V1-AGENT-MOBILE-08). PINs and OTP NEVER travel in params.
  WalletToCash: undefined;
  WalletToCashAmount: {
    customer: ResolvedCustomerRecipientView;
    amountMinor?: string;
  };
  WalletToCashConfirm: {
    customer: ResolvedCustomerRecipientView;
    amountMinor: string;
    idempotencyKey: string;
  };
  /**
   * A088. Takes NO parameters by design: the recovery screen reads the interrupted operation from
   * durable storage, keyed by the authenticated Agent. A parameter here would let a caller assert
   * which operation to show, which is the open-redirect this screen exists to avoid.
   */
  SessionExpiredRecovery: undefined;
  WalletToCashSuccess: {
    result: AgentCashOutResult;
    amountMinor: string;
    customerDisplay?: string;
    customerReceivingNumber?: string;
  };

  // Agent Cash→Cash Claim Assist (V1-AGENT-MOBILE-09 + ARENA 1 6-digit locator redemption;
  // legacy UUID transferId variant retained internally for compatibility — NEVER populate transferId with a 6-digit transferNumber).
  // transferCode and OTP NEVER travel in params.
  CashToCashClaim: undefined;
  CashToCashClaimConfirm:
    | {
        customer: ResolvedCustomerRecipientView;
        senderPhone: string;
        transferNumber: string;
        beneficiaryPhone: string;
        transferId?: never;
      }
    | {
        customer: ResolvedCustomerRecipientView;
        transferId: string;
        beneficiaryPhone: string;
        senderPhone?: never;
        transferNumber?: never;
      };
  CashToCashClaimSuccess: {
    result: AgentCashToCashClaimResult;
    customerDisplay?: string;
    customerReceivingNumber?: string;
    pendingLocatorClaim?: boolean;
    /** The claim was approved a moment ago on this phone, so the cash has not been given yet. */
    justClaimed?: boolean;
  };

  BankWithdrawal: undefined;

  // Unified history + history-derived receipt (V1-AGENT-MOBILE-06).
  // The filter vocabulary is the shared AgentHistoryType (backend VALID_TYPES in
  // src/agent/agent-transaction-history.service.ts), so extending the history
  // surface (e.g. EXTERNAL_BANK_TRANSFER) only changes one type.
  TransactionReceipt: {
    itemId: string;
    filter?: AgentHistoryType;
  };
};

// React Navigation's documented global augmentation. It must be a `namespace` with an interface
// that only extends RootStackParamList — that inheritance IS the registration, so the "empty body"
// is the mechanism, not a placeholder. Rewriting it as a type alias breaks the augmentation.
/* eslint-disable @typescript-eslint/no-namespace, @typescript-eslint/no-empty-object-type -- required shape for React Navigation global typing */
declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
/* eslint-enable @typescript-eslint/no-namespace, @typescript-eslint/no-empty-object-type */
