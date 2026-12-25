export type RootStackParamList = {
  // Unauthenticated screens
  Splash: undefined;
  Welcome: undefined;
  Login: undefined;
  /** Emergency block from another phone. */
  BlockAccount: undefined;
  Registration: undefined;
  /**
   * ARENA 4 (C-9) — self-service credential recovery. Unauthenticated by design: it exists for a
   * customer who cannot sign in, and it never issues a session.
   */
  CredentialRecovery: {
    purpose: 'LOGIN_PASSCODE' | 'TRANSACTION_PIN';
    /** Prefill only; never proof of ownership. */
    phone?: string;
  };
  /** ARENA 4 — first-login rotation of a workforce-issued temporary password. */
  CredentialRotation: undefined;

  // Authenticated screens
  Home: undefined;
  /** `identifier` prefills the account number when To Banks hands over a MonieNaija account. */
  SendMoney: { identifier?: string; amountMinor?: string; note?: string } | undefined;
  /** The customer's own QR code, and a request that adds an amount and a reason. */
  ReceiveMoney: undefined;
  /** Transfers made automatically on chosen days. */
  ScheduledTransfers: undefined;
  NewScheduledTransfer: undefined;
  /** Camera scanner for MonieNaija codes. */
  ScanCode: undefined;
  /** Account statement as a PDF. */
  Statement: undefined;
  /** Fingerprint, other phones and the emergency account block. */
  Security: undefined;
  /**
   * ARENA 20 (O06) — the Transfer footer entry. Exposes the two separate transfer routes
   * (To MonieNaija, To Banks) as distinct choices; never a shared Wallet/Bank mode toggle.
   */
  TransferChooser: undefined;
  /**
   * ARENA 20 (F05/F09/F06) — To Banks external journey entry: account number + searchable
   * bank directory with automatic name enquiry. No manual "Verify recipient" step.
   */
  BankTransfer: undefined;
  /**
   * ARENA 20 (O24) — saved-beneficiary management (v8 p13). Remove is the approved per-row
   * action; renaming stays disabled until its audit/migration proposal is approved.
   */
  SavedBeneficiaries: undefined;
  // INTEGRATION (integration/main-backend-frontend-20261030): `main` ships FundWalletScreen and
  // WithdrawScreen (and had these two route keys); the backend lineage's navigator never registers
  // them and its own screen set uses the /customers/me/* contract instead. Both screens therefore
  // arrive from `main` as unregistered orphans, which broke `tsc` once the lineage's version of this
  // file won the merge. The keys are restored so the mobile app compiles and nothing from `main` is
  // deleted, but the screens stay unregistered: registering them would surface a customer funding /
  // withdrawal UI whose generic routes (/wallets, /deposits, /withdrawals) are workforce-gated under
  // the authorisation resolution in docs/integration/20261030-CONTROLLED-INTEGRATION-REPORT.md
  // (open item D-01). Registration is the mobile owner's decision once D-01 is settled.
  FundWallet: undefined;
  Withdraw: undefined;
  /**
   * ARENA 5: customer self-service bank withdrawal, backed by
   * POST /customers/me/withdrawal-commitments. Bound to the customer's own session, PIN and a
   * verified BANK_ACCOUNT beneficiary; it reserves funds and creates the dispatch intent, but
   * never submits to a provider itself.
   */
  BankWithdrawal: undefined;
  Transactions: undefined;
  /** ARENA 4: single-transaction details/receipt, backed by GET /customers/me/transactions/:transferId. */
  TransactionDetail: {
    transactionId: string;
    /** Optional list-row preview so the receipt can render while the detail read is in flight. */
    preview?: {
      type?: string | null;
      narration?: string | null;
      reference?: string | null;
      amountMinor?: string | number | null;
      currency?: string;
      status?: string | null;
      createdAt?: string | null;
    };
  };
  /** Receipt-first view of the same exact SELF-scoped transaction. */
  TransactionReceipt: {
    transactionId: string;
    preview?: {
      type?: string | null;
      narration?: string | null;
      reference?: string | null;
      amountMinor?: string | number | null;
      currency?: string;
      status?: string | null;
      createdAt?: string | null;
    };
  };
  /** ARENA 4: verification, tier and limits detail, backed by GET /customers/me/kyc + /me/limits. */
  KycStatus: undefined;
  /** ARENA 4: honest funding entry point (no in-app funding product exists yet). */
  AddMoney: undefined;
  /**
   * ARENA 3D: bank transfer status and recovery, backed by
   * GET /customers/me/banking/transfers/:operationReference.
   *
   * Reachable by reference rather than by a transfer id because the reference is what a customer can
   * read to support, and it is the identity the durable operation is keyed on.
   */
  TransferStatus: { operationReference: string };
  Profile: undefined;
  /**
   * ARENA 20 — Board 02 shows a Cards tile on Home. No card product exists anywhere in the
   * customer backend, so this screen is an honest, themed empty state rather than a fabricated
   * card wallet: it says cards are not issued yet and offers the real support path.
   */
  Cards: undefined;
  TransactionPin: undefined;
  Support: undefined;
  CreateSupportTicket:
    | undefined
    | {
        category?: string;
        subject?: string;
        description?: string;
        relatedTransferId?: string;
        fundingRequestId?: string;
      };
  SupportTicketDetail: { ticketId: string };
  /**
   * ARENA 22 — notification history, backed by the existing
   * `GET /customers/me/notifications` inbox contract. This is the destination for a push tap that
   * has no more specific target, and the authoritative (unmasked) record behind every notification.
   */
  Notifications: undefined;
};

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
