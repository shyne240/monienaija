import type {
  CustomerBeneficiaryStatus,
  CustomerBeneficiaryType,
} from './customer-beneficiary.enums';

export interface CreateCustomerBeneficiaryCommand {
  type: CustomerBeneficiaryType;
  displayName: string;
  reference: string;
  destinationIdentifier: string;
  destinationName?: string;
  destinationInstitution?: string;
  nickname?: string;
  actor: string;
  /** Saving preference for the NEW row only; default true. Never touches other rows. */
  saveRecipient?: boolean;
}

export interface UpdateCustomerBeneficiaryCommand {
  status: CustomerBeneficiaryStatus;
  actor: string;
  version?: number;
  /** Optional saving-preference toggle; touches only `saved_at` (+version), never status/verified. */
  saved?: boolean;
}

export interface VerifyCustomerBeneficiaryCommand {
  verifiedBy: string;
  verificationMethod: string;
  remarks?: string;
}

export interface CustomerBeneficiaryView {
  id: string;
  customerId: string | null;
  agentId: string | null;
  walletRecipientType: 'CUSTOMER' | 'AGENT' | null;
  walletRecipientId: string | null;
  type: CustomerBeneficiaryType;
  displayName: string;
  reference: string;
  destinationIdentifier: string;
  destinationName: string | null;
  destinationInstitution: string | null;
  nickname: string | null;
  status: CustomerBeneficiaryStatus;
  verified: boolean;
  /** Saving preference (saved_at IS NOT NULL). Additive field — BANK-IDENTITY-SAVING-PROPOSAL v2. */
  saved: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
