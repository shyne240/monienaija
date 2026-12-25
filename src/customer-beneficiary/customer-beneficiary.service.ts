import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError, Repository } from 'typeorm';

import { Customer } from '../customer/customer.entity';
import { AuditService } from '../operations/audit.service';
import { BeneficiaryHistory } from './beneficiary-history.entity';
import { BeneficiaryOwnership } from './beneficiary-ownership.entity';
import { BeneficiaryVerification } from './beneficiary-verification.entity';
import { CustomerBeneficiary } from './customer-beneficiary.entity';
import {
  BeneficiaryHistoryAction,
  CustomerBeneficiaryStatus,
  CustomerBeneficiaryType,
} from './customer-beneficiary.enums';
import type { RecipientResolution } from '../agent/agent-receiving-number.types';
import type {
  CreateCustomerBeneficiaryCommand,
  CustomerBeneficiaryView,
  UpdateCustomerBeneficiaryCommand,
  VerifyCustomerBeneficiaryCommand,
} from './customer-beneficiary.types';

@Injectable()
export class CustomerBeneficiaryService {
  constructor(
    @InjectRepository(CustomerBeneficiary)
    private readonly beneficiaryRepository: Repository<CustomerBeneficiary>,
    @InjectRepository(BeneficiaryOwnership)
    private readonly ownershipRepository: Repository<BeneficiaryOwnership>,
    @InjectRepository(BeneficiaryVerification)
    private readonly verificationRepository: Repository<BeneficiaryVerification>,
    @InjectRepository(BeneficiaryHistory)
    private readonly historyRepository: Repository<BeneficiaryHistory>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /** Create a verified internal wallet beneficiary in the existing ownership/history model.
   * Only server-side resolution may supply recipient; no caller-supplied owner or type is trusted.
   */
  async createResolvedWalletBeneficiary(
    owner: { type: 'CUSTOMER' | 'AGENT'; id: string },
    recipient: RecipientResolution,
    nicknameRaw?: string,
    /** Saving preference for the NEW row only (default true); never touches other rows. */
    saveRecipient = true,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(owner.id, 'ownerId');
    this.assertUuid(recipient.ownerId, 'recipientId');
    if (recipient.status !== 'ACTIVE')
      throw new BadRequestException('Beneficiary recipient is not active');
    if (recipient.ownerType === owner.type && recipient.ownerId === owner.id)
      throw new BadRequestException('Cannot add self as beneficiary');
    if (recipient.ownerType !== 'CUSTOMER' && recipient.ownerType !== 'AGENT')
      throw new BadRequestException('Unsupported beneficiary recipient');
    const displayName = this.normalizeText(recipient.display, 'displayName', 200);
    const destinationIdentifier = this.normalizeText(
      recipient.receivingNumber,
      'destinationIdentifier',
      160,
    );
    const normalizedDestinationIdentifier = this.normalizeDestination(destinationIdentifier);
    const nickname = this.normalizeOptionalText(nicknameRaw, 'nickname', 120) ?? displayName;
    const reference = `wallet-ben-${randomUUID()}`;
    const ownerFields =
      owner.type === 'CUSTOMER'
        ? { customerId: owner.id, agentId: null }
        : { customerId: null, agentId: owner.id };
    try {
      return await this.dataSource.transaction(async (manager) => {
        if (owner.type === 'CUSTOMER')
          await this.requireCustomer(manager.getRepository(Customer), owner.id);
        else {
          const rows: Array<{ id: string }> = await manager.query(
            `SELECT id FROM agents WHERE id=$1 AND status='ACTIVE' AND deleted_at IS NULL FOR SHARE`,
            [owner.id],
          );
          if (!rows.length) throw new NotFoundException('Agent not found');
        }
        const repository = manager.getRepository(CustomerBeneficiary);
        const destinationCandidates = await repository.find({
          where:
            owner.type === 'CUSTOMER'
              ? { customerId: owner.id, normalizedDestinationIdentifier }
              : { agentId: owner.id, normalizedDestinationIdentifier },
        });
        // v2 A.4: non-bank namespace — a BANK_ACCOUNT row with the same identifier is a
        // different destination and must not block this create.
        const existing =
          destinationCandidates.find((row) => row.type !== CustomerBeneficiaryType.BANK_ACCOUNT) ??
          null;
        if (existing && this.isNotDeleted(existing.deletedAt))
          throw new ConflictException('A beneficiary for this destination already exists');
        let beneficiary = await repository.save(
          repository.create({
            id: randomUUID(),
            ...ownerFields,
            type:
              recipient.ownerType === 'CUSTOMER'
                ? CustomerBeneficiaryType.INTERNAL_CUSTOMER
                : CustomerBeneficiaryType.INTERNAL_AGENT,
            walletRecipientType: recipient.ownerType,
            walletRecipientId: recipient.ownerId,
            displayName,
            reference,
            destinationIdentifier,
            normalizedDestinationIdentifier,
            destinationName: displayName,
            destinationInstitution: 'MONIE_NAIJA',
            nickname,
            savedAt: saveRecipient === false ? null : new Date(),
            status: CustomerBeneficiaryStatus.PENDING,
            verified: false,
            version: 1,
            deletedAt: null,
          }),
        );
        const ownership = await manager.getRepository(BeneficiaryOwnership).save(
          manager.getRepository(BeneficiaryOwnership).create({
            id: randomUUID(),
            beneficiaryId: beneficiary.id,
            ...ownerFields,
            version: 1,
            deletedAt: null,
          }),
        );
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          beneficiary.id,
          'CREATED',
          owner.id,
          undefined,
          this.beneficiaryValues(beneficiary),
        );
        await this.audit(
          manager,
          'BENEFICIARY_OWNERSHIP',
          ownership.id,
          'CREATED',
          owner.id,
          undefined,
          this.ownershipValues(ownership),
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.CREATED,
          owner.id,
          null,
          beneficiary.status,
          null,
          false,
          { type: beneficiary.type, reference },
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.OWNERSHIP_CREATED,
          owner.id,
          null,
          null,
          null,
          null,
          { ownershipId: ownership.id },
        );
        beneficiary.verified = true;
        const verification = await manager.getRepository(BeneficiaryVerification).save(
          manager.getRepository(BeneficiaryVerification).create({
            id: randomUUID(),
            beneficiaryId: beneficiary.id,
            verifiedBy: owner.id,
            verifiedAt: new Date(),
            verificationMethod: 'WALLET_RECIPIENT_RESOLUTION',
            remarks: null,
            deletedAt: null,
          }),
        );
        beneficiary = await repository.save(beneficiary);
        await this.audit(
          manager,
          'BENEFICIARY_VERIFICATION',
          verification.id,
          'CREATED',
          owner.id,
          undefined,
          this.verificationValues(verification),
        );
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          beneficiary.id,
          'VERIFIED',
          owner.id,
          { verified: false },
          { verified: true, version: beneficiary.version },
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.VERIFIED,
          owner.id,
          CustomerBeneficiaryStatus.PENDING,
          CustomerBeneficiaryStatus.PENDING,
          false,
          true,
          { verificationId: verification.id, verificationMethod: verification.verificationMethod },
        );
        beneficiary.status = CustomerBeneficiaryStatus.ACTIVE;
        beneficiary = await repository.save(beneficiary);
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          beneficiary.id,
          'STATUS_UPDATED',
          owner.id,
          { status: CustomerBeneficiaryStatus.PENDING },
          { status: beneficiary.status, verified: true, version: beneficiary.version },
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.STATUS_CHANGED,
          owner.id,
          CustomerBeneficiaryStatus.PENDING,
          beneficiary.status,
          true,
          true,
          {},
        );
        return this.toView(beneficiary);
      });
    } catch (error) {
      throw this.mapBeneficiaryUniqueViolation(
        error,
        'A beneficiary for this destination already exists',
      );
    }
  }

  async listAgentBeneficiaries(agentId: string): Promise<CustomerBeneficiaryView[]> {
    this.assertUuid(agentId, 'agentId');
    const rows = await this.beneficiaryRepository.find({ where: { agentId } });
    return this.sortByCreatedAt(
      rows.filter((row) => this.isNotDeleted(row.deletedAt)).map((row) => this.toView(row)),
    );
  }

  async getAgentBeneficiary(
    agentId: string,
    beneficiaryId: string,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(agentId, 'agentId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    const beneficiary = await this.beneficiaryRepository.findOne({
      where: { id: beneficiaryId, agentId },
    });
    if (!beneficiary || !this.isNotDeleted(beneficiary.deletedAt))
      throw new NotFoundException('Beneficiary not found');
    return this.toView(beneficiary);
  }

  async updateAgentBeneficiary(
    agentId: string,
    beneficiaryId: string,
    status: CustomerBeneficiaryStatus,
    /** Optional saving-preference toggle; touches only `saved_at` (+version), never status. */
    savedPreference?: boolean,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(agentId, 'agentId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    if (
      ![
        CustomerBeneficiaryStatus.ACTIVE,
        CustomerBeneficiaryStatus.SUSPENDED,
        CustomerBeneficiaryStatus.DELETED,
      ].includes(status)
    )
      throw new BadRequestException('Invalid beneficiary status');
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(CustomerBeneficiary);
      const beneficiary = await repository.findOne({
        where: { id: beneficiaryId, agentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!beneficiary || !this.isNotDeleted(beneficiary.deletedAt))
        throw new NotFoundException('Beneficiary not found');
      // v2 Part B — saving preference only; never eligibility/status.
      const wantsSavedToggle =
        savedPreference !== undefined &&
        (savedPreference ? beneficiary.savedAt === null : beneficiary.savedAt !== null);
      if (wantsSavedToggle) {
        beneficiary.savedAt = savedPreference ? new Date() : null;
      }
      if (beneficiary.status === status) {
        if (!wantsSavedToggle) return this.toView(beneficiary);
        const savedRow = await repository.save(beneficiary);
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          savedRow.id,
          'SAVED_UPDATED',
          agentId,
          { saved: !savedPreference },
          { saved: !!savedPreference, version: savedRow.version },
        );
        return this.toView(savedRow);
      }
      this.assertStatusTransition(beneficiary.status, status);
      const previous = beneficiary.status;
      beneficiary.status = status;
      if (status === CustomerBeneficiaryStatus.DELETED) beneficiary.deletedAt = new Date();
      const saved = await repository.save(beneficiary);
      await this.audit(
        manager,
        'CUSTOMER_BENEFICIARY',
        saved.id,
        'STATUS_UPDATED',
        agentId,
        { status: previous },
        { status: saved.status, verified: saved.verified, version: saved.version },
      );
      await this.appendHistory(
        manager,
        saved.id,
        BeneficiaryHistoryAction.STATUS_CHANGED,
        agentId,
        previous,
        saved.status,
        saved.verified,
        saved.verified,
        {},
      );
      return this.toView(saved);
    });
  }

  async createBeneficiary(
    customerId: string,
    command: CreateCustomerBeneficiaryCommand,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(customerId, 'customerId');
    const actor = this.normalizeActor(command.actor);
    const displayName = this.normalizeText(command.displayName, 'displayName', 200);
    const reference = this.normalizeReference(command.reference);
    const destinationIdentifier = this.normalizeText(
      command.destinationIdentifier,
      'destinationIdentifier',
      160,
    );
    const normalizedDestinationIdentifier = this.normalizeDestination(destinationIdentifier);
    const destinationName = this.normalizeOptionalText(
      command.destinationName,
      'destinationName',
      200,
    );
    const destinationInstitution = this.normalizeOptionalText(
      command.destinationInstitution,
      'destinationInstitution',
      200,
    );
    const nickname = this.normalizeOptionalText(command.nickname, 'nickname', 120);

    try {
      const beneficiaryId = await this.dataSource.transaction(async (manager) => {
        await this.requireCustomer(manager.getRepository(Customer), customerId);
        // BANK_ACCOUNT identity — canonical governed-directory code only (v2 A.2).
        // The database enforces the same rule via fk_customer_beneficiaries_bank_identity;
        // service validation and the constraint must agree.
        let canonicalBankCode: string | null = null;
        if (command.type === CustomerBeneficiaryType.BANK_ACCOUNT) {
          canonicalBankCode = (command.destinationInstitution ?? '').trim().toUpperCase();
          if (!/^[A-Z0-9]{3,20}$/.test(canonicalBankCode)) {
            throw new BadRequestException(
              'destinationInstitution must be a canonical bank code from the governed directory',
            );
          }
          const banks: Array<{ status: string }> = await manager.query(
            `SELECT status FROM banks WHERE bank_code = $1`,
            [canonicalBankCode],
          );
          if (!banks.length) {
            throw new NotFoundException('Bank not found in the authoritative directory');
          }
          if (banks[0]!.status !== 'ACTIVE') {
            throw new BadRequestException('The requested bank is not ACTIVE');
          }
        }
        const repository = manager.getRepository(CustomerBeneficiary);
        const existingReference = await repository.findOne({
          where: { reference },
          withDeleted: true,
        });
        if (existingReference) {
          throw new ConflictException(`Beneficiary reference ${reference} already exists`);
        }
        // v2 A.4: duplicate lookup is scoped to the full identity of the caller's
        // namespace — fetch the identifier candidates, then match the exact namespace
        // (type + canonical bank code) in code, so the wrong type or wrong bank can never
        // match, be returned, or be blocked.
        const destinationCandidates = await repository.find({
          where: { customerId, normalizedDestinationIdentifier },
        });
        const existingDestination =
          destinationCandidates.find((row) =>
            canonicalBankCode !== null
              ? row.type === CustomerBeneficiaryType.BANK_ACCOUNT &&
                row.destinationInstitution === canonicalBankCode
              : row.type !== CustomerBeneficiaryType.BANK_ACCOUNT,
          ) ?? null;
        if (existingDestination && this.isNotDeleted(existingDestination.deletedAt)) {
          throw new ConflictException('A beneficiary for this destination already exists');
        }
        const beneficiary = await repository.save(
          repository.create({
            id: randomUUID(),
            customerId,
            type: command.type,
            displayName,
            reference,
            destinationIdentifier,
            normalizedDestinationIdentifier,
            destinationName,
            destinationInstitution: canonicalBankCode ?? destinationInstitution,
            nickname,
            savedAt: command.saveRecipient === false ? null : new Date(),
            status: CustomerBeneficiaryStatus.PENDING,
            verified: false,
            version: 1,
            deletedAt: null,
          }),
        );
        const ownership = await manager.getRepository(BeneficiaryOwnership).save(
          manager.getRepository(BeneficiaryOwnership).create({
            id: randomUUID(),
            beneficiaryId: beneficiary.id,
            customerId,
            version: 1,
            deletedAt: null,
          }),
        );
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          beneficiary.id,
          'CREATED',
          actor,
          undefined,
          this.beneficiaryValues(beneficiary),
        );
        await this.audit(
          manager,
          'BENEFICIARY_OWNERSHIP',
          ownership.id,
          'CREATED',
          actor,
          undefined,
          this.ownershipValues(ownership),
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.CREATED,
          actor,
          null,
          beneficiary.status,
          null,
          beneficiary.verified,
          { type: beneficiary.type, reference: beneficiary.reference },
        );
        await this.appendHistory(
          manager,
          beneficiary.id,
          BeneficiaryHistoryAction.OWNERSHIP_CREATED,
          actor,
          null,
          null,
          null,
          null,
          { ownershipId: ownership.id },
        );
        return beneficiary.id;
      });
      return this.getBeneficiary(customerId, beneficiaryId);
    } catch (error) {
      throw this.mapBeneficiaryUniqueViolation(
        error,
        'A beneficiary for this destination already exists',
        `Beneficiary reference ${reference} already exists`,
      );
    }
  }

  async listBeneficiaries(customerId: string): Promise<CustomerBeneficiaryView[]> {
    this.assertUuid(customerId, 'customerId');
    await this.requireCustomer(this.customerRepository, customerId);
    const beneficiaries = await this.beneficiaryRepository.find({ where: { customerId } });
    return this.sortByCreatedAt(
      beneficiaries
        .filter((beneficiary) => this.isNotDeleted(beneficiary.deletedAt))
        .map((beneficiary) => this.toView(beneficiary)),
    );
  }

  async getBeneficiary(
    customerId: string,
    beneficiaryId: string,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(customerId, 'customerId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    await this.requireCustomer(this.customerRepository, customerId);
    const beneficiary = await this.beneficiaryRepository.findOne({
      where: { id: beneficiaryId, customerId },
    });
    if (!beneficiary || !this.isNotDeleted(beneficiary.deletedAt)) {
      throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
    }
    return this.toView(beneficiary);
  }

  async updateBeneficiary(
    customerId: string,
    beneficiaryId: string,
    command: UpdateCustomerBeneficiaryCommand,
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(customerId, 'customerId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    const actor = this.normalizeActor(command.actor);
    return this.dataSource.transaction(async (manager) => {
      await this.requireCustomer(manager.getRepository(Customer), customerId);
      const repository = manager.getRepository(CustomerBeneficiary);
      // Row lock: serializes concurrent preference and status updates on the same
      // beneficiary so neither can overwrite the other (v2 verification, point 2).
      const beneficiary = await repository.findOne({
        where: { id: beneficiaryId, customerId },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (!beneficiary) {
        throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
      }
      if (
        !this.isNotDeleted(beneficiary.deletedAt) ||
        beneficiary.status === CustomerBeneficiaryStatus.DELETED
      ) {
        if (command.status === CustomerBeneficiaryStatus.ACTIVE) {
          throw new ConflictException('DELETED beneficiaries cannot become ACTIVE again');
        }
        throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
      }
      if (command.version !== undefined && command.version !== beneficiary.version) {
        throw new ConflictException('Beneficiary version is stale');
      }
      // v2 Part B: saving preference is toggled independently of status/verified.
      // Save OFF only clears saved_at on THIS row; it can never suspend, deactivate
      // or otherwise alter eligibility/status.
      const wantsSavedChange =
        command.saved !== undefined &&
        (command.saved ? beneficiary.savedAt === null : beneficiary.savedAt !== null);
      if (wantsSavedChange) {
        beneficiary.savedAt = command.saved ? new Date() : null;
      }
      if (beneficiary.status === command.status) {
        if (!wantsSavedChange) {
          return this.toView(beneficiary);
        }
        const savedPreference = await repository.save(beneficiary);
        await this.audit(
          manager,
          'CUSTOMER_BENEFICIARY',
          savedPreference.id,
          'SAVED_UPDATED',
          actor,
          { saved: !command.saved },
          { saved: !!command.saved, version: savedPreference.version },
        );
        return this.toView(savedPreference);
      }
      this.assertStatusTransition(beneficiary.status, command.status);
      const previousStatus = beneficiary.status;
      const previousVerified = beneficiary.verified;
      beneficiary.status = command.status;
      if (command.status === CustomerBeneficiaryStatus.DELETED) {
        beneficiary.deletedAt = new Date();
      }
      const saved = await repository.save(beneficiary);
      await this.audit(
        manager,
        'CUSTOMER_BENEFICIARY',
        saved.id,
        'STATUS_UPDATED',
        actor,
        { status: previousStatus, verified: previousVerified },
        { status: saved.status, verified: saved.verified, version: saved.version },
      );
      await this.appendHistory(
        manager,
        saved.id,
        BeneficiaryHistoryAction.STATUS_CHANGED,
        actor,
        previousStatus,
        saved.status,
        previousVerified,
        saved.verified,
        {},
      );
      return this.toView(saved);
    });
  }

  /**
   * Owner-scoped, preference-ONLY update (v2 verification, point 2).
   *
   * The command carries no status or verified field, and this method never reads or
   * writes them: structurally it cannot mutate eligibility/status or verification.
   * It touches `saved_at` (+version/updated_at and a SAVED_UPDATED audit) on the one
   * owner-scoped row, under a pessimistic row lock so a concurrent status update and a
   * concurrent preference update serialize and both persist — neither overwrites the other.
   */
  async setSavedPreference(
    owner: { type: 'CUSTOMER' | 'AGENT'; id: string },
    beneficiaryId: string,
    command: { saved: boolean; actor: string; version?: number },
  ): Promise<CustomerBeneficiaryView> {
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    const actor = this.normalizeActor(command.actor);
    return this.dataSource.transaction(async (manager) => {
      if (owner.type === 'CUSTOMER') {
        await this.requireCustomer(manager.getRepository(Customer), owner.id);
      } else {
        const agents: Array<{ id: string }> = await manager.query(
          `SELECT id FROM agents WHERE id=$1 AND status='ACTIVE' AND deleted_at IS NULL FOR SHARE`,
          [owner.id],
        );
        if (!agents.length) throw new NotFoundException('Agent not found');
      }
      const repository = manager.getRepository(CustomerBeneficiary);
      const where =
        owner.type === 'CUSTOMER'
          ? { id: beneficiaryId, customerId: owner.id }
          : { id: beneficiaryId, agentId: owner.id };
      const beneficiary = await repository.findOne({
        where,
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (!beneficiary || !this.isNotDeleted(beneficiary.deletedAt)) {
        throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
      }
      if (command.version !== undefined && command.version !== beneficiary.version) {
        throw new ConflictException('Beneficiary version is stale');
      }
      const currentlySaved = beneficiary.savedAt !== null && beneficiary.savedAt !== undefined;
      if (command.saved === currentlySaved) {
        return this.toView(beneficiary);
      }
      beneficiary.savedAt = command.saved ? new Date() : null;
      const savedRow = await repository.save(beneficiary);
      await this.audit(
        manager,
        'CUSTOMER_BENEFICIARY',
        savedRow.id,
        'SAVED_UPDATED',
        actor,
        { saved: currentlySaved },
        { saved: command.saved, version: savedRow.version },
      );
      return this.toView(savedRow);
    });
  }

  async verifyBeneficiary(
    customerId: string,
    beneficiaryId: string,
    command: VerifyCustomerBeneficiaryCommand,
  ): Promise<BeneficiaryVerification> {
    this.assertUuid(customerId, 'customerId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    const verifiedBy = this.normalizeActor(command.verifiedBy);
    const verificationMethod = this.normalizeText(
      command.verificationMethod,
      'verificationMethod',
      80,
    );
    const remarks = this.normalizeOptionalText(command.remarks, 'remarks', 500);
    return this.dataSource.transaction(async (manager) => {
      await this.requireCustomer(manager.getRepository(Customer), customerId);
      const repository = manager.getRepository(CustomerBeneficiary);
      const beneficiary = await repository.findOne({
        where: { id: beneficiaryId, customerId },
        withDeleted: true,
      });
      if (!beneficiary || !this.isNotDeleted(beneficiary.deletedAt)) {
        throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
      }
      if (beneficiary.status === CustomerBeneficiaryStatus.DELETED) {
        throw new ConflictException('Deleted beneficiaries cannot be verified');
      }
      const previousStatus = beneficiary.status;
      const previousVerified = beneficiary.verified;
      beneficiary.verified = true;
      const saved = await repository.save(beneficiary);
      const verification = await manager.getRepository(BeneficiaryVerification).save(
        manager.getRepository(BeneficiaryVerification).create({
          id: randomUUID(),
          beneficiaryId: saved.id,
          verifiedBy,
          verifiedAt: new Date(),
          verificationMethod,
          remarks,
          deletedAt: null,
        }),
      );
      await this.audit(
        manager,
        'CUSTOMER_BENEFICIARY',
        saved.id,
        'VERIFIED',
        verifiedBy,
        { status: previousStatus, verified: previousVerified },
        { status: saved.status, verified: saved.verified, version: saved.version },
      );
      await this.audit(
        manager,
        'BENEFICIARY_VERIFICATION',
        verification.id,
        'CREATED',
        verifiedBy,
        undefined,
        this.verificationValues(verification),
      );
      await this.appendHistory(
        manager,
        saved.id,
        BeneficiaryHistoryAction.VERIFIED,
        verifiedBy,
        previousStatus,
        saved.status,
        previousVerified,
        saved.verified,
        { verificationId: verification.id, verificationMethod },
      );
      return verification;
    });
  }

  async listHistory(customerId: string, beneficiaryId: string): Promise<BeneficiaryHistory[]> {
    this.assertUuid(customerId, 'customerId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    await this.requireCustomer(this.customerRepository, customerId);
    await this.requireBeneficiary(this.beneficiaryRepository, customerId, beneficiaryId, true);
    const history = await this.historyRepository.find({ where: { beneficiaryId } });
    return this.sortByCreatedAt(history.filter((entry) => this.isNotDeleted(entry.deletedAt)));
  }

  async getOwnership(customerId: string, beneficiaryId: string): Promise<BeneficiaryOwnership> {
    this.assertUuid(customerId, 'customerId');
    this.assertUuid(beneficiaryId, 'beneficiaryId');
    await this.requireCustomer(this.customerRepository, customerId);
    await this.requireBeneficiary(this.beneficiaryRepository, customerId, beneficiaryId, true);
    const ownership = await this.ownershipRepository.findOne({
      where: { beneficiaryId },
    });
    if (!ownership || !this.isNotDeleted(ownership.deletedAt)) {
      throw new NotFoundException(`Ownership for beneficiary ${beneficiaryId} was not found`);
    }
    return ownership;
  }

  private async requireCustomer(
    repository: Repository<Customer>,
    customerId: string,
  ): Promise<Customer> {
    const customer = await repository.findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException(`Customer ${customerId} was not found`);
    }
    return customer;
  }

  private async requireBeneficiary(
    repository: Repository<CustomerBeneficiary>,
    customerId: string,
    beneficiaryId: string,
    includeDeleted = false,
  ): Promise<CustomerBeneficiary> {
    const beneficiary = await repository.findOne({
      where: { id: beneficiaryId, customerId },
      ...(includeDeleted ? { withDeleted: true } : {}),
    });
    if (!beneficiary || (!includeDeleted && !this.isNotDeleted(beneficiary.deletedAt))) {
      throw new NotFoundException(`Beneficiary ${beneficiaryId} was not found`);
    }
    return beneficiary;
  }

  private assertStatusTransition(
    current: CustomerBeneficiaryStatus,
    next: CustomerBeneficiaryStatus,
  ): void {
    const allowed: Record<CustomerBeneficiaryStatus, CustomerBeneficiaryStatus[]> = {
      [CustomerBeneficiaryStatus.PENDING]: [
        CustomerBeneficiaryStatus.ACTIVE,
        CustomerBeneficiaryStatus.SUSPENDED,
        CustomerBeneficiaryStatus.DELETED,
      ],
      [CustomerBeneficiaryStatus.ACTIVE]: [
        CustomerBeneficiaryStatus.SUSPENDED,
        CustomerBeneficiaryStatus.DELETED,
      ],
      [CustomerBeneficiaryStatus.SUSPENDED]: [
        CustomerBeneficiaryStatus.ACTIVE,
        CustomerBeneficiaryStatus.DELETED,
      ],
      [CustomerBeneficiaryStatus.DELETED]: [],
    };
    if (!allowed[current].includes(next)) {
      throw new ConflictException(`Invalid beneficiary transition from ${current} to ${next}`);
    }
  }

  private async appendHistory(
    manager: EntityManager,
    beneficiaryId: string,
    action: BeneficiaryHistoryAction,
    actor: string,
    previousStatus: CustomerBeneficiaryStatus | null,
    newStatus: CustomerBeneficiaryStatus | null,
    previousVerified: boolean | null,
    newVerified: boolean | null,
    metadata: Record<string, unknown>,
  ): Promise<BeneficiaryHistory> {
    const history = await manager.getRepository(BeneficiaryHistory).save(
      manager.getRepository(BeneficiaryHistory).create({
        id: randomUUID(),
        beneficiaryId,
        action,
        previousStatus,
        newStatus,
        previousVerified,
        newVerified,
        actor,
        metadata,
        deletedAt: null,
      }),
    );
    await this.audit(
      manager,
      'BENEFICIARY_HISTORY',
      history.id,
      'CREATED',
      actor,
      undefined,
      this.historyValues(history),
    );
    return history;
  }

  private async audit(
    manager: EntityManager,
    entityType: string,
    entityId: string,
    action: string,
    actor: string,
    previousValues?: Record<string, unknown>,
    newValues?: Record<string, unknown>,
  ): Promise<void> {
    await this.auditService.record(manager, {
      entityType,
      entityId,
      action,
      actor,
      previousValues,
      newValues,
    });
  }

  private normalizeReference(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_.:-]{0,159}$/.test(normalized)) {
      throw new BadRequestException('reference must contain 1 to 160 safe characters');
    }
    return normalized;
  }

  private normalizeDestination(value: string): string {
    const normalized = value
      .trim()
      .toLowerCase()
      .replace(/[\s()-]/g, '');
    if (!normalized || normalized.length > 160) {
      throw new BadRequestException('destinationIdentifier must contain 1 to 160 characters');
    }
    return normalized;
  }

  private normalizeActor(value: string): string {
    return this.normalizeText(value, 'actor', 160);
  }

  private normalizeOptionalText(
    value: string | undefined,
    field: string,
    max: number,
  ): string | null {
    if (value === undefined) {
      return null;
    }
    const normalized = value.trim();
    if (normalized.length > max) {
      throw new BadRequestException(`${field} must contain at most ${max} characters`);
    }
    return normalized || null;
  }

  private normalizeText(value: string, field: string, max: number): string {
    const normalized = value.trim();
    if (!normalized || normalized.length > max) {
      throw new BadRequestException(`${field} must contain 1 to ${max} characters`);
    }
    return normalized;
  }

  private assertUuid(value: string, field: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      throw new BadRequestException(`${field} must be a UUID`);
    }
  }

  private isNotDeleted(value: Date | null | undefined): boolean {
    return value === null || value === undefined;
  }

  private sortByCreatedAt<T extends { createdAt: Date }>(records: T[]): T[] {
    return [...records].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
  }

  private toView(beneficiary: CustomerBeneficiary): CustomerBeneficiaryView {
    return {
      id: beneficiary.id,
      customerId: beneficiary.customerId,
      agentId: beneficiary.agentId,
      walletRecipientType: beneficiary.walletRecipientType,
      walletRecipientId: beneficiary.walletRecipientId,
      type: beneficiary.type,
      displayName: beneficiary.displayName,
      reference: beneficiary.reference,
      destinationIdentifier: beneficiary.destinationIdentifier,
      destinationName: beneficiary.destinationName,
      destinationInstitution: beneficiary.destinationInstitution,
      nickname: beneficiary.nickname,
      status: beneficiary.status,
      verified: beneficiary.verified,
      saved: beneficiary.savedAt !== null && beneficiary.savedAt !== undefined,
      version: beneficiary.version,
      createdAt: beneficiary.createdAt,
      updatedAt: beneficiary.updatedAt,
    };
  }

  private beneficiaryValues(beneficiary: CustomerBeneficiary): Record<string, unknown> {
    return {
      customerId: beneficiary.customerId,
      agentId: beneficiary.agentId,
      walletRecipientType: beneficiary.walletRecipientType,
      walletRecipientId: beneficiary.walletRecipientId,
      type: beneficiary.type,
      displayName: beneficiary.displayName,
      reference: beneficiary.reference,
      destinationIdentifier: beneficiary.destinationIdentifier,
      destinationName: beneficiary.destinationName,
      destinationInstitution: beneficiary.destinationInstitution,
      nickname: beneficiary.nickname,
      status: beneficiary.status,
      verified: beneficiary.verified,
      version: beneficiary.version,
    };
  }

  private ownershipValues(ownership: BeneficiaryOwnership): Record<string, unknown> {
    return {
      beneficiaryId: ownership.beneficiaryId,
      customerId: ownership.customerId,
      agentId: ownership.agentId,
      version: ownership.version,
    };
  }

  private verificationValues(verification: BeneficiaryVerification): Record<string, unknown> {
    return {
      beneficiaryId: verification.beneficiaryId,
      verifiedBy: verification.verifiedBy,
      verifiedAt: verification.verifiedAt,
      verificationMethod: verification.verificationMethod,
      remarks: verification.remarks,
    };
  }

  private historyValues(history: BeneficiaryHistory): Record<string, unknown> {
    return {
      beneficiaryId: history.beneficiaryId,
      action: history.action,
      previousStatus: history.previousStatus,
      newStatus: history.newStatus,
      previousVerified: history.previousVerified,
      newVerified: history.newVerified,
      actor: history.actor,
      metadata: history.metadata,
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) {
      return false;
    }
    const driverError = error.driverError as { code?: string };
    return driverError.code === '23505';
  }

  /**
   * v2 A.4 — map ONLY the intended unique constraints on `customer_beneficiaries` to their
   * contract conflicts (destination vs reference). Any other failure — including an
   * unexpected unique violation — propagates unchanged instead of being misreported.
   */
  private mapBeneficiaryUniqueViolation(
    error: unknown,
    destinationMessage: string,
    referenceMessage?: string,
  ): unknown {
    if (!this.isUniqueViolation(error)) return error;
    const driverError = (error as QueryFailedError).driverError as { constraint?: string };
    switch (driverError.constraint) {
      case 'uq_customer_beneficiaries_reference':
        return new ConflictException(referenceMessage ?? 'Beneficiary reference already exists');
      case 'uq_customer_beneficiaries_customer_destination':
      case 'uq_customer_beneficiaries_customer_destination_nonbank':
      case 'uq_customer_beneficiaries_customer_bank_destination':
        return new ConflictException(destinationMessage);
      default:
        return error;
    }
  }
}
