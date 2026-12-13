import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

import { CustomerBeneficiaryStatus, CustomerBeneficiaryType } from './customer-beneficiary.enums';

@Entity({ name: 'customer_beneficiaries' })
@Index('uq_customer_beneficiaries_reference', ['reference'], { unique: true })
// ARENA 20 (BANK-IDENTITY-SAVING-PROPOSAL v2): destination identity is namespaced —
// non-bank rows keep identifier-only uniqueness; BANK_ACCOUNT rows are unique on
// (owner, identifier, canonical bank code). Mirrors migration 1785753601400.
@Index(
  'uq_customer_beneficiaries_customer_destination_nonbank',
  ['customerId', 'normalizedDestinationIdentifier'],
  {
    unique: true,
    where: "deleted_at IS NULL AND beneficiary_type <> 'BANK_ACCOUNT'",
  },
)
@Index(
  'uq_customer_beneficiaries_customer_bank_destination',
  ['customerId', 'normalizedDestinationIdentifier', 'destinationInstitution'],
  {
    unique: true,
    where: "deleted_at IS NULL AND beneficiary_type = 'BANK_ACCOUNT'",
  },
)
@Index('idx_customer_beneficiaries_customer_status', ['customerId', 'status'])
@Check(
  'chk_customer_beneficiaries_type',
  "beneficiary_type IN ('INTERNAL_CUSTOMER', 'INTERNAL_AGENT', 'BANK_ACCOUNT', 'MOBILE_MONEY', 'CASH_AGENT')",
)
@Check(
  'chk_customer_beneficiaries_status',
  "status IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'DELETED')",
)
@Check('chk_customer_beneficiaries_reference', "reference ~ '^[a-z0-9][a-z0-9_.:-]{0,159}$'")
@Check('chk_customer_beneficiaries_version', 'version > 0')
export class CustomerBeneficiary {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId!: string | null;

  @Column({ name: 'agent_id', type: 'uuid', nullable: true })
  agentId!: string | null;

  @Column({ name: 'wallet_recipient_type', type: 'varchar', length: 12, nullable: true })
  walletRecipientType!: 'CUSTOMER' | 'AGENT' | null;

  @Column({ name: 'wallet_recipient_id', type: 'uuid', nullable: true })
  walletRecipientId!: string | null;

  @Column({ name: 'beneficiary_type', type: 'varchar', length: 30 })
  type!: CustomerBeneficiaryType;

  @Column({ name: 'display_name', type: 'varchar', length: 200 })
  displayName!: string;

  @Column({ type: 'varchar', length: 160 })
  reference!: string;

  @Column({ name: 'destination_identifier', type: 'varchar', length: 160 })
  destinationIdentifier!: string;

  @Column({ name: 'normalized_destination_identifier', type: 'varchar', length: 160 })
  normalizedDestinationIdentifier!: string;

  @Column({ name: 'destination_name', type: 'varchar', length: 200, nullable: true })
  destinationName!: string | null;

  @Column({ name: 'destination_institution', type: 'varchar', length: 200, nullable: true })
  destinationInstitution!: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  nickname!: string | null;

  @Column({ type: 'varchar', length: 20, default: CustomerBeneficiaryStatus.PENDING })
  status!: CustomerBeneficiaryStatus;

  @Column({ type: 'boolean', default: false })
  verified!: boolean;

  /** Saving preference only — never eligibility/status (BANK-IDENTITY-SAVING-PROPOSAL v2, Part B). */
  @Column({ name: 'saved_at', type: 'timestamptz', nullable: true })
  savedAt!: Date | null;

  @VersionColumn({ type: 'integer', default: 1 })
  version!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
