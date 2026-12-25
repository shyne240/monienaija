import { readSecuritySettings } from '../security-settings/security-settings';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

import { Customer } from '../customer/customer.entity';
import { CustomerContactMethod } from '../customer/customer-contact-method.entity';
import { ContactMethodType } from '../customer/customer.enums';
import { CustomerProfile } from '../customer/customer-profile.entity';
import { CustomerService } from '../customer/customer.service';
import { CustomerTransactionPinService } from '../customer/customer-transaction-pin.service';
import { WalletAccount } from '../wallet/wallet-account.entity';
import { WalletService } from '../wallet/wallet.service';
import { CustomerStatus } from '../customer/customer.enums';
import { WalletOwnerClass, WalletStatus } from '../wallet/wallet.enums';
import { Transfer } from '../transfer/transfer.entity';
import { TransferStatus } from '../transfer/transfer.enums';
import { TransferService } from '../transfer/transfer.service';
import {
  AuthenticationSessionService,
  DEFAULT_SESSION_AUDIENCE,
} from '../customer-authentication/authentication-session.service';
import { AuthenticationExecutionService } from '../customer-authentication/authentication-execution.service';
import { CustomerAuthenticationService } from '../customer-authentication/customer-authentication.service';
import { PasswordHashVerificationService } from '../customer-authentication/password-hash-verification.service';
import { AuditService } from '../operations/audit.service';
import { RecipientResolutionService } from '../agent/recipient-resolution.service';
import { CustomerBeneficiaryService } from '../customer-beneficiary/customer-beneficiary.service';
import type { CustomerBeneficiaryView } from '../customer-beneficiary/customer-beneficiary.types';
import type { RecipientResolution } from '../agent/agent-receiving-number.types';
import { CustomerBeneficiaryStatus } from '../customer-beneficiary/customer-beneficiary.enums';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { CustomerLoginDto } from './dto/customer-login.dto';
import { RotateInitialCustomerCredentialDto } from './dto/rotate-initial-customer-credential.dto';
import { PasswordHashAlgorithm } from '../customer-authentication/customer-authentication.enums';
import { CustomerTransactionHistoryService } from './customer-transaction-history.service';
import { CustomerLimitViewService } from '../limit-catalog/customer-limit-view.service';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller()
export class CustomerAppController {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(CustomerProfile)
    private readonly profileRepository: Repository<CustomerProfile>,
    @InjectRepository(CustomerContactMethod)
    private readonly contactRepository: Repository<CustomerContactMethod>,
    @InjectRepository(WalletAccount)
    private readonly walletRepository: Repository<WalletAccount>,
    @InjectRepository(Transfer)
    private readonly transferRepository: Repository<Transfer>,
    private readonly customerService: CustomerService,
    private readonly walletService: WalletService,
    private readonly transferService: TransferService,
    private readonly sessionService: AuthenticationSessionService,
    private readonly executionService: AuthenticationExecutionService,
    private readonly customerAuthService: CustomerAuthenticationService,
    private readonly passwordVerificationService: PasswordHashVerificationService,
    private readonly auditService: AuditService,
    private readonly pinService: CustomerTransactionPinService,
    private readonly recipientService: RecipientResolutionService,
    private readonly beneficiaryService: CustomerBeneficiaryService,
    private readonly dataSource: DataSource,
    private readonly transactionHistoryService: CustomerTransactionHistoryService,
    private readonly customerLimitViewService: CustomerLimitViewService,
  ) {}

  // ──────────────────────────────────────────────
  // Authentication / Session / Me  (contract #1)
  // ──────────────────────────────────────────────

  @Post('customers/sessions')
  @HttpCode(200)
  async login(@Body() dto: CustomerLoginDto) {
    const identifier = dto.customerId || dto.identifier || dto.phone;
    if (!identifier) {
      throw new BadRequestException('customerId, identifier, or phone is required');
    }
    const result = await this.executionService.authenticate({
      customerId: identifier,
      password: dto.password,
      actor: identifier,
    });
    if (!result.authenticated) {
      throw new UnauthorizedException('Invalid credentials');
    }
    // V1-CUSTOMER-CREDENTIALS-01 — workforce-issued temporary credentials must be rotated
    // before any session exists. Verification succeeded, but NO session is issued.
    if (result.rotationRequired === true) {
      if (
        typeof this.sessionService.isFinanciallyEligible === 'function' &&
        !(await this.sessionService.isFinanciallyEligible(result.customerId))
      ) {
        throw new UnauthorizedException('Invalid credentials');
      }
      return {
        rotationRequired: true,
        customerId: result.customerId,
      };
    }
    try {
      const session = await this.sessionService.issue({
        authentication: result,
        actor: result.customerId,
        audience: DEFAULT_SESSION_AUDIENCE,
      });
      return {
        accessToken: session.accessToken,
        tokenType: session.tokenType,
        expiresAt: session.expiresAt,
        customerId: session.principal.customerId,
        sessionId: session.sessionId,
        idleTimeoutMinutes: (await readSecuritySettings(this.dataSource)).appIdleMinutes,
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        throw new UnauthorizedException('Invalid credentials');
      }
      throw error;
    }
  }

  @Post('customers/credentials/rotate')
  @HttpCode(200)
  async rotateInitialCredential(@Body() dto: RotateInitialCustomerCredentialDto) {
    // Unauthenticated rotate surface (registry: CUSTOMER_LOGIN mode — the customer holds no
    // session yet). Step 1: prove the current (temporary) password through the REAL
    // authentication execution path (lockout/failed-attempt accounting intact).
    const auth = await this.executionService.authenticate({
      customerId: dto.customerId,
      password: dto.currentPassword,
      actor: dto.customerId,
    });
    if (!auth.authenticated || !auth.credentialId) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (
      typeof this.sessionService.isFinanciallyEligible === 'function' &&
      !(await this.sessionService.isFinanciallyEligible(auth.customerId))
    ) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (auth.rotationRequired !== true) {
      // Rotation is only for workforce-issued temporary credentials; normal credentials
      // are not rotated through this surface (no second password-management path invented).
      throw new ForbiddenException('Credential rotation is not pending');
    }
    if (dto.newPassword === dto.currentPassword) {
      throw new BadRequestException('newPassword must differ from currentPassword');
    }
    // Hash server-side with the module's established PBKDF2 convention.
    const newHash = this.pbkdf2PasswordHash(dto.newPassword);
    const credentialId = auth.credentialId;
    const customerId = auth.customerId;
    // CD-12: Rotate the initial credential, revoke any pre-existing sessions, and issue the
    // customer's first session inside ONE atomic database transaction so a failure during
    // session issuance rolls back rotation_required=false and never strands the customer.
    try {
      const session = await this.dataSource.transaction(async (manager) => {
        const credential = await this.customerAuthService.rotateInitialPasswordInManager(
          manager,
          customerId,
          credentialId,
          {
            passwordHash: newHash,
            hashAlgorithm: PasswordHashAlgorithm.PBKDF2,
            actor: customerId,
          },
        );
        await this.sessionService.revokeAllForCredentialInManager(
          manager,
          credential.id,
          customerId,
          'Credential rotated after first login',
        );
        return this.sessionService.issueInManager(manager, {
          authentication: {
            authenticated: true,
            customerId,
            credentialId: credential.id,
            passwordVersion: credential.passwordVersion,
          },
          actor: customerId,
          audience: DEFAULT_SESSION_AUDIENCE,
        });
      });
      // Return the same minimal safe payload as login — no hashes, no raw credential.
      return {
        accessToken: session.accessToken,
        tokenType: session.tokenType,
        expiresAt: session.expiresAt,
        customerId: session.principal.customerId,
        sessionId: session.sessionId,
        idleTimeoutMinutes: (await readSecuritySettings(this.dataSource)).appIdleMinutes,
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        throw new UnauthorizedException('Invalid credentials');
      }
      throw error;
    }
  }

  @Post('customers/login')
  @HttpCode(200)
  async loginAlias(@Body() dto: CustomerLoginDto) {
    return this.login(dto);
  }

  @Post('customers/sessions/logout')
  @HttpCode(200)
  async logout(@Req() req: AuthenticatedRequest) {
    const token = this.extractToken(req);
    if (!token) throw new UnauthorizedException('Authentication required');
    const principal = req.authorizationPrincipal;
    const actor = principal?.customerId ?? 'unknown-customer';
    await this.sessionService.revoke({ token, actor, reason: 'Customer logout' });
    return { revoked: true };
  }

  @Post('customers/logout')
  @HttpCode(200)
  async logoutAlias(@Req() req: AuthenticatedRequest) {
    return this.logout(req);
  }

  @Get('customers/me')
  async getMe(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const customer = await this.customerRepository.findOne({ where: { id: principal.customerId } });
    if (!customer || customer.deletedAt !== null) throw new NotFoundException('Customer not found');
    return {
      id: customer.id,
      reference: customer.reference,
      type: customer.type,
      status: customer.status,
      kycLevel: customer.kycLevel,
      kycStatus: customer.kycStatus,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
  }

  // ──────────────────────────────────────────────
  // Profile  (contract #2)
  // ──────────────────────────────────────────────

  @Get('customers/me/profile')
  async getProfile(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const customer = await this.customerRepository.findOne({ where: { id: principal.customerId } });
    if (!customer || customer.deletedAt !== null) throw new NotFoundException('Customer not found');
    let profile: CustomerProfile | null = null;
    try {
      profile = await this.customerService.getProfile(principal.customerId!);
    } catch {
      profile = null;
    }
    // Return safe projection - never include hashes / audit
    return {
      id: customer.id,
      reference: customer.reference,
      status: customer.status,
      type: customer.type,
      kycLevel: customer.kycLevel,
      kycStatus: customer.kycStatus,
      profile: profile
        ? {
            id: profile.id,
            customerId: profile.customerId,
            displayName: profile.displayName,
            legalName: profile.legalName,
            nationality: profile.nationality,
            isActive: profile.isActive,
            createdAt: profile.createdAt,
            updatedAt: profile.updatedAt,
          }
        : null,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
  }

  @Get('customers/me/status')
  async getStatus(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const customer = await this.customerRepository.findOne({ where: { id: principal.customerId } });
    if (!customer || customer.deletedAt !== null) throw new NotFoundException('Customer not found');
    return {
      id: customer.id,
      reference: customer.reference,
      status: customer.status,
      kycLevel: customer.kycLevel,
      kycStatus: customer.kycStatus,
    };
  }

  // ──────────────────────────────────────────────
  // Limits (V1-CUSTOMER-08) — customer-safe read-only projection of the
  // authoritative limit-catalog architecture (LimitProfileResolverService +
  // LimitEnforcementService). SELF only (no :id param — eliminates IDOR by
  // construction). Never exposes limitProfileCode, assignmentId, ruleId,
  // channel, or any other internal policy identifier — see
  // CustomerLimitViewService for the exact projection contract.
  // ──────────────────────────────────────────────

  @Get('customers/me/limits')
  async getMyLimits(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    return this.customerLimitViewService.getMyLimits(principal.customerId!);
  }

  // ──────────────────────────────────────────────
  // Profile PATCH (A26) — only displayName mutable, SELF, thin
  // ──────────────────────────────────────────────

  @Patch('customers/me/profile')
  async patchProfile(@Req() req: AuthenticatedRequest, @Body() dto: Record<string, unknown>) {
    const principal = this.requireCustomerPrincipal(req);
    // Whitelist: only displayName is mutable via normal profile PATCH
    const allowed = new Set(['displayName']);
    const immutable = [
      'id',
      'customerId',
      'reference',
      'status',
      'type',
      'kycLevel',
      'kycStatus',
      'legalName',
      'nationality',
      'dateOfBirth',
      'isActive',
      'createdAt',
      'updatedAt',
      'deletedAt',
      'walletId',
      'ledgerAccountId',
      'balanceMinor',
      'passwordHash',
      'pinHash',
      'kyc_approval',
      'agentStatus',
      'roles',
    ];
    for (const key of Object.keys(dto ?? {})) {
      if (!allowed.has(key)) {
        // If they try to set an immutable/security-sensitive field, fail closed
        if (
          immutable.includes(key) ||
          [
            'kycLevel',
            'kycStatus',
            'status',
            'reference',
            'type',
            'legalName',
            'nationality',
            'dateOfBirth',
            'isActive',
            'customerId',
            'id',
            'passwordHash',
            'pinHash',
            'wallet',
            'ledger',
            'audit',
          ].includes(key)
        ) {
          throw new BadRequestException(`Field '${key}' is not mutable via profile update`);
        }
        // Unknown field also rejected (prevent mass assignment)
        throw new BadRequestException(`Field '${key}' is not allowed`);
      }
    }
    const raw = dto?.displayName;
    if (typeof raw !== 'string') throw new BadRequestException('displayName must be a string');
    const displayName = raw.trim();
    if (displayName.length === 0 || displayName.length > 200)
      throw new BadRequestException('displayName must be 1 to 200 characters');
    // Basic hygiene: disallow control chars
    if ([...displayName].some((character) => character.charCodeAt(0) <= 0x1f))
      throw new BadRequestException('displayName contains invalid characters');
    const customer = await this.customerRepository.findOne({ where: { id: principal.customerId } });
    if (!customer || customer.deletedAt !== null) throw new NotFoundException('Customer not found');
    let profile: CustomerProfile | null = null;
    try {
      profile = await this.customerService.getProfile(principal.customerId!);
    } catch {
      throw new NotFoundException('Profile not found');
    }
    if (!profile || profile.deletedAt !== null || !profile.isActive)
      throw new NotFoundException('Profile not found');
    if (profile.displayName === displayName) {
      // No change — return safe projection
      return {
        id: customer.id,
        reference: customer.reference,
        status: customer.status,
        type: customer.type,
        kycLevel: customer.kycLevel,
        kycStatus: customer.kycStatus,
        profile: {
          id: profile.id,
          customerId: profile.customerId,
          displayName: profile.displayName,
          legalName: profile.legalName,
          nationality: profile.nationality,
          isActive: profile.isActive,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
        },
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
      };
    }
    // Reuse existing transaction/audit pattern — keep controller thin, no hashing/policy here
    const updated = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerProfile);
      const locked = await repo.findOne({
        where: { id: profile.id, customerId: principal.customerId },
      });
      if (!locked || locked.deletedAt !== null) throw new NotFoundException('Profile not found');
      const previousValues = { displayName: locked.displayName };
      locked.displayName = displayName;
      const saved = await repo.save(locked);
      await this.auditService.record(manager, {
        entityType: 'CUSTOMER_PROFILE',
        entityId: saved.id,
        action: 'PROFILE_UPDATED',
        actor: principal.customerId!,
        previousValues,
        newValues: { displayName: saved.displayName },
      });
      return saved;
    });
    return {
      id: customer.id,
      reference: customer.reference,
      status: customer.status,
      type: customer.type,
      kycLevel: customer.kycLevel,
      kycStatus: customer.kycStatus,
      profile: {
        id: updated.id,
        customerId: updated.customerId,
        displayName: updated.displayName,
        legalName: updated.legalName,
        nationality: updated.nationality,
        isActive: updated.isActive,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      },
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
  }

  // ──────────────────────────────────────────────
  // Password change (A26) — reuse existing credential service, no new auth engine
  // ──────────────────────────────────────────────

  @Post('customers/me/password')
  @HttpCode(200)
  async changePassword(@Req() req: AuthenticatedRequest, @Body() dto: Record<string, unknown>) {
    const principal = this.requireCustomerPrincipal(req);
    const currentPassword = dto?.currentPassword;
    const newPassword = dto?.newPassword;
    if (typeof currentPassword !== 'string' || currentPassword.length === 0)
      throw new BadRequestException('currentPassword is required');
    if (typeof newPassword !== 'string' || newPassword.length === 0)
      throw new BadRequestException('newPassword is required');
    if (currentPassword.length > 1024 || newPassword.length > 128)
      throw new BadRequestException('Password length is invalid');
    // ARENA 20 credential contract: a changed login credential is exactly six numeric
    // digits (authoritative, not client-only). currentPassword verification stays
    // permissive so existing non-conforming credentials keep working until changed.
    if (!/^\d{6}$/.test(newPassword))
      throw new BadRequestException('newPassword must be exactly 6 numeric digits');
    if (currentPassword === newPassword)
      throw new BadRequestException('newPassword must be different from currentPassword');
    // Contract: exactly six digits, not trivially same. Preserved policy checks live above.
    // Verify current credential via existing execution service (PBKDF2/lockout, audit, timingSafeEqual)
    const authResult = await this.executionService.authenticate({
      customerId: principal.customerId!,
      password: currentPassword,
      actor: principal.customerId!,
    });
    if (!authResult.authenticated) {
      // Do not reveal whether customer or credential missing — generic
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (authResult.accountLocked) {
      throw new UnauthorizedException('Account is locked');
    }
    const credentialId = authResult.credentialId!;
    // Ensure new password not same as old via verification (defense even if same string already checked)
    // Fetch credential view for version
    const credentialView = await this.customerAuthService.getCredential(
      principal.customerId!,
      credentialId,
    );
    const newHash = (() => {
      const salt = randomBytes(16);
      const iterations = 10000;
      const derived = pbkdf2Sync(newPassword, salt, iterations, 32, 'sha256');
      return `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    })();
    const nextVersion = (credentialView.passwordVersion ?? 1) + 1;
    const customerId = principal.customerId!;
    const currentSessionId = principal.sessionId;
    await this.dataSource.transaction(async (manager) => {
      await this.customerAuthService.rotatePasswordInManager(
        manager,
        customerId,
        credentialId,
        {
          passwordHash: newHash,
          hashAlgorithm: PasswordHashAlgorithm.PBKDF2,
          passwordVersion: nextVersion,
          actor: customerId,
        },
        { revokeSessions: false },
      );
      if (currentSessionId) {
        await this.sessionService.rebindSessionPasswordVersionInManager(
          manager,
          currentSessionId,
          customerId,
          credentialId,
          nextVersion,
          customerId,
        );
      }
      await this.sessionService.revokeAllForCredentialInManager(
        manager,
        credentialId,
        customerId,
        'Password changed',
        new Date(),
        currentSessionId ? { exceptSessionId: currentSessionId } : undefined,
      );
    });
    return { changed: true, passwordVersion: nextVersion };
  }

  /** Proves the person holding the phone knows the login passcode. Counts towards lockout. */
  private async requirePasscode(principal: AuthorizationPrincipal, dto: Record<string, unknown>) {
    const passcode = dto?.passcode;
    if (typeof passcode !== 'string' || !passcode || passcode.length > 1024)
      throw new BadRequestException('passcode is required');
    const result = await this.executionService.authenticate({
      customerId: principal.customerId!,
      password: passcode,
      actor: principal.customerId!,
    });
    if (!result.authenticated || result.accountLocked)
      throw new UnauthorizedException('Current password is incorrect');
  }

  /**
   * "Block my account": nothing can be sent and nobody can sign in, on any phone, until MonieNaija
   * staff have spoken to the customer and reactivated the account. Balances are untouched.
   */
  @Post('customers/me/block')
  @HttpCode(200)
  async blockMyAccount(@Req() req: AuthenticatedRequest, @Body() dto: Record<string, unknown>) {
    const principal = this.requireCustomerPrincipal(req);
    await this.requirePasscode(principal, dto);
    await this.customerService.updateStatus(principal.customerId!, {
      status: CustomerStatus.SUSPENDED,
      actor: `customer-self-block:${principal.customerId!}`,
    });
    return { blocked: true };
  }

  /** Signs out every other phone and leaves this one signed in. */
  @Post('customers/me/sessions/revoke-others')
  @HttpCode(200)
  async signOutOtherPhones(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT DISTINCT credential_id AS id FROM authentication_sessions
        WHERE customer_id=$1 AND status='ACTIVE' AND id<>$2`,
      [principal.customerId, principal.sessionId],
    );
    await this.dataSource.transaction(async (manager) => {
      for (const row of rows)
        await this.sessionService.revokeAllForCredentialInManager(
          manager,
          row.id,
          principal.customerId!,
          'Signed out from another phone',
          new Date(),
          { exceptSessionId: principal.sessionId! },
        );
    });
    return { signedOut: true };
  }

  // ──────────────────────────────────────────────
  // Session read (A26) — safe projection, no token hash
  // ──────────────────────────────────────────────

  @Get('customers/me/sessions')
  async listSessions(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    // Safe read via DataSource query, never expose tokenHash/refresh secrets
    // Use AuthenticationSession entity via DataSource
    const rows: Array<{
      id: string;
      audience: string;
      status: string;
      issued_at: Date;
      expires_at: Date;
      last_seen_at: Date | null;
      revoked_at: Date | null;
    }> = await this.dataSource.query(
      `SELECT id, audience, status, issued_at, expires_at, last_seen_at, revoked_at FROM authentication_sessions WHERE customer_id = $1 ORDER BY issued_at DESC, id DESC`,
      [principal.customerId],
    );
    return {
      customerId: principal.customerId,
      sessions: rows.map((r) => ({
        id: r.id,
        current: r.id === principal.sessionId,
        audience: r.audience,
        status: r.status,
        issuedAt: r.issued_at,
        expiresAt: r.expires_at,
        lastSeenAt: r.last_seen_at,
        revokedAt: r.revoked_at,
      })),
    };
  }

  // ──────────────────────────────────────────────
  // Wallet / Balance  (contract #4) — ledger-derived only
  // ──────────────────────────────────────────────

  @Get('customers/me/wallets')
  async listWallets(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const wallets = await this.walletService.listWallets(principal.customerId);
    // Never leak internal creationIdempotencyKey
    return wallets.map((w) => ({
      id: w.id,
      customerId: w.customerId,
      currency: w.currency,
      status: w.status,
      ledgerAccountId: w.ledgerAccountId,
      balanceMinor: w.balanceMinor,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    }));
  }

  @Get('customers/me/wallets/:walletId')
  async getWallet(@Param('walletId') walletId: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const wallet = await this.walletService.getWallet(walletId);
    if (wallet.customerId !== principal.customerId) throw new NotFoundException('Wallet not found');
    return {
      id: wallet.id,
      customerId: wallet.customerId,
      currency: wallet.currency,
      status: wallet.status,
      ledgerAccountId: wallet.ledgerAccountId,
      balanceMinor: wallet.balanceMinor,
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  @Get('customers/me/wallets/:walletId/balance')
  async getWalletBalance(@Param('walletId') walletId: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const wallet = await this.walletService.getWallet(walletId);
    if (wallet.customerId !== principal.customerId) throw new NotFoundException('Wallet not found');
    const balance = await this.walletService.getWalletBalance(walletId);
    return {
      walletId: balance.walletId,
      currency: balance.currency,
      balanceMinor: balance.balanceMinor,
      // ledger-derived, not cached
    };
  }

  @Get('customers/me/financial-position')
  async getFinancialPosition(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const wallets = await this.walletService.listWallets(principal.customerId);
    const ngnWallet = wallets.find((w) => w.currency === 'NGN');
    if (!ngnWallet) {
      return {
        customerId: principal.customerId,
        currency: 'NGN',
        balanceMinor: '0',
        availableBalanceMinor: '0',
        walletExists: false,
        wallets: [],
      };
    }
    return {
      customerId: principal.customerId,
      currency: ngnWallet.currency,
      balanceMinor: ngnWallet.balanceMinor,
      availableBalanceMinor: ngnWallet.balanceMinor,
      walletExists: true,
      walletId: ngnWallet.id,
      ledgerAccountId: ngnWallet.ledgerAccountId,
      status: ngnWallet.status,
      wallets: wallets.map((w) => ({
        id: w.id,
        currency: w.currency,
        status: w.status,
        balanceMinor: w.balanceMinor,
      })),
    };
  }

  // ──────────────────────────────────────────────
  // Receiving Identity  (contract #5) — reuse phone contact
  // ──────────────────────────────────────────────

  @Get('customers/me/receiving-identity')
  async getReceivingIdentity(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const contacts = await this.contactRepository.find({
      where: { customerId: principal.customerId },
    });
    const primaryPhone =
      contacts.find((c) => c.type === ContactMethodType.PHONE && c.isPrimary) ??
      contacts.find((c) => c.type === ContactMethodType.PHONE) ??
      null;
    if (!primaryPhone) {
      return { customerId: principal.customerId, receivingIdentity: null, status: 'NONE' };
    }
    return {
      customerId: principal.customerId,
      receivingIdentity: primaryPhone.normalizedValue ?? primaryPhone.value,
      type: primaryPhone.type,
      isPrimary: primaryPhone.isPrimary,
      status: 'ACTIVE',
    };
  }

  @Get('customers/me/receiving-number')
  async getReceivingNumberAlias(@Req() req: AuthenticatedRequest) {
    const identity = await this.getReceivingIdentity(req);
    return {
      customerId: identity.customerId,
      receivingNumber: identity.receivingIdentity,
      status: identity.status,
    };
  }

  // ──────────────────────────────────────────────
  // Recipient Resolution  (contract #6) — reuse RecipientResolutionService
  // ──────────────────────────────────────────────

  @Get('customers/me/recipient')
  async resolveRecipient(
    @Query('identifier') identifier: string,
    @Req() req: AuthenticatedRequest,
  ) {
    this.requireCustomerPrincipal(req);
    if (!identifier || typeof identifier !== 'string' || identifier.trim().length === 0) {
      throw new BadRequestException('identifier is required');
    }
    // Delegate to existing service (thin, no second ledger)
    return this.recipientService.resolve(identifier.trim());
  }

  @Get('customers/me/transfer-recipient')
  async resolveTransferRecipient(
    @Query('identifier') identifier: string,
    @Query('currency') currency: string,
    @Req() req: AuthenticatedRequest,
  ) {
    this.requireCustomerPrincipal(req);
    return this.recipientService.resolveForWalletTransfer(identifier, currency);
  }

  // ──────────────────────────────────────────────
  // Wallet→Wallet  (contract #7) — reuse TransferService engine
  // ──────────────────────────────────────────────

  @Post('customers/me/transfers')
  @HttpCode(201)
  async createTransfer(
    @Req() req: AuthenticatedRequest,
    @Body()
    dto: {
      sourceWalletId: string;
      destinationWalletId?: string;
      beneficiaryId?: string;
      amountMinor: string;
      currency: string;
      reference?: string;
      narration?: string;
      pin?: string;
    },
  ) {
    const principal = this.requireCustomerPrincipal(req);
    const rawHeaders = req.headers as Record<string, unknown>;
    const idempotencyKey =
      (rawHeaders['idempotency-key'] as string | undefined) ??
      (rawHeaders['Idempotency-Key'] as string | undefined);
    const key = (idempotencyKey ?? '').trim();
    if (!key) throw new BadRequestException('Idempotency-Key header is required');
    // Mutually exclusive destination: exactly one of destinationWalletId OR beneficiaryId
    const hasDestWallet =
      typeof dto.destinationWalletId === 'string' &&
      String(dto.destinationWalletId).trim().length > 0;
    const hasBeneficiary =
      typeof dto.beneficiaryId === 'string' && String(dto.beneficiaryId).trim().length > 0;
    if (hasDestWallet && hasBeneficiary) {
      throw new BadRequestException(
        'Provide exactly one of destinationWalletId or beneficiaryId, not both',
      );
    }
    if (!hasDestWallet && !hasBeneficiary) {
      throw new BadRequestException('Either destinationWalletId or beneficiaryId is required');
    }
    let resolvedDestinationWalletId: string;
    if (hasBeneficiary) {
      const beneficiaryId = String(dto.beneficiaryId).trim();
      // Ownership enforced: scoped query WHERE id=$1 AND customer_id=$2, also require ACTIVE+verified
      let beneficiary: CustomerBeneficiaryView & {
        normalizedDestinationIdentifier?: string | null;
      };
      try {
        beneficiary = await this.beneficiaryService.getBeneficiary(
          principal.customerId!,
          beneficiaryId,
        );
      } catch {
        // Do not leak existence — generic not-found for foreign or missing
        throw new NotFoundException('Beneficiary not found');
      }
      if (beneficiary.status !== CustomerBeneficiaryStatus.ACTIVE) {
        throw new BadRequestException('Beneficiary is not active');
      }
      if (!beneficiary.verified) {
        throw new BadRequestException('Beneficiary is not verified');
      }
      const destIdentifier =
        beneficiary.destinationIdentifier ?? beneficiary.normalizedDestinationIdentifier;
      if (!destIdentifier) throw new BadRequestException('Beneficiary has no destination');
      let resolution: RecipientResolution;
      try {
        resolution = await this.recipientService.resolve(String(destIdentifier));
      } catch {
        throw new BadRequestException('Beneficiary recipient could not be resolved');
      }
      if (!resolution || resolution.ownerType !== 'CUSTOMER') {
        throw new BadRequestException('Beneficiary does not resolve to a wallet customer');
      }
      if (
        beneficiary.walletRecipientId &&
        (beneficiary.walletRecipientType !== resolution.ownerType ||
          beneficiary.walletRecipientId !== resolution.ownerId)
      )
        throw new ConflictException('Beneficiary recipient identity has changed');
      // Resolve to canonical wallet via WalletService (reuse existing indexes, no new query pattern)
      const wallets = await this.walletService.listWallets(resolution.ownerId);
      if (!wallets || wallets.length === 0) {
        throw new NotFoundException('Destination wallet not found for beneficiary');
      }
      // Never fall back to a different currency or silently select among multiple matches.
      // The transfer engine rechecks wallet and owner eligibility under its financial locks.
      const currency = String(dto.currency ?? 'NGN')
        .trim()
        .toUpperCase();
      const eligible = wallets.filter(
        (wallet) =>
          wallet.currency.toUpperCase() === currency && wallet.status === WalletStatus.ACTIVE,
      );
      if (eligible.length === 0)
        throw new NotFoundException('Eligible destination wallet not found for beneficiary');
      if (eligible.length !== 1)
        throw new ConflictException('Destination wallet selection is ambiguous');
      resolvedDestinationWalletId = eligible[0]!.id;
    } else {
      const rawDest = String(dto.destinationWalletId).trim();
      if (!rawDest) throw new BadRequestException('destinationWalletId is required');
      resolvedDestinationWalletId = rawDest;
    }
    // Ensure source wallet belongs to SELF (fail-closed ownership binding)
    const rawSource = dto.sourceWalletId;
    if (typeof rawSource !== 'string' || !String(rawSource).trim()) {
      throw new BadRequestException('sourceWalletId is required');
    }
    const source = await this.walletService.getWallet(String(rawSource).trim());
    if (source.customerId !== principal.customerId)
      throw new NotFoundException('Source wallet not found');
    // ── A24 Customer Transaction PIN authorization (reuse PBKDF2 service, keep controller thin) ──
    // PIN is bound to authenticated CUSTOMER principal (do not trust body customerId), verified immediately before financial execution.
    // PIN is never persisted in requestHash/transfer metadata/journal/audit/response/logs (pinoHttp redacts req.body.pin, requestHash is business params only).
    const rawPin = dto.pin;
    if (
      rawPin === undefined ||
      rawPin === null ||
      (typeof rawPin === 'string' && rawPin.trim().length === 0)
    ) {
      throw new UnauthorizedException('Transaction PIN required');
    }
    if (typeof rawPin !== 'string' || !/^\d{4,12}$/.test(rawPin.trim())) {
      throw new UnauthorizedException('Invalid PIN format');
    }
    const pin = rawPin.trim();
    const verifier = {
      verify: (candidate: string, _alg: string, hash: string) => {
        try {
          const parts = hash.split('$');
          if (parts.length !== 5 || parts[0]?.toUpperCase() !== 'PBKDF2')
            return { verified: false };
          const digest = (parts[1]?.toLowerCase() as 'sha256' | 'sha512') ?? 'sha256';
          const iter = Number(parts[2]);
          const salt = Buffer.from(parts[3] ?? '', 'base64url');
          const expected = Buffer.from(parts[4] ?? '', 'base64url');
          if (!salt.length || !expected.length || !Number.isSafeInteger(iter) || iter <= 0)
            return { verified: false };
          const derived = pbkdf2Sync(candidate, salt, iter, expected.length, digest);
          if (derived.length !== expected.length) return { verified: false };
          return { verified: timingSafeEqual(derived, expected) };
        } catch {
          return { verified: false };
        }
      },
    };
    const outcome = await this.pinService.verifyTransactionPin(
      principal.customerId,
      { pin, actor: principal.customerId },
      verifier,
    );
    if (!outcome.verified) {
      if (outcome.locked || outcome.failureReason === 'PIN_LOCKED') {
        throw new UnauthorizedException('Customer PIN is locked');
      }
      if (outcome.failureReason === 'PIN_NOT_FOUND') {
        throw new UnauthorizedException('Transaction PIN not set');
      }
      throw new UnauthorizedException('Invalid PIN');
    }
    // PIN verified — do not pass PIN to TransferService (keeps requestHash = sha256(business params only), idempotent for same op)
    // Beneficiary resolution: beneficiaryId is NOT part of requestHash; resolved wallet is. This ensures economically same transfer (beneficiaryId→W vs destinationWalletId=W, same amount/currency/ref/narration) with same Idempotency-Key is idempotent (no double post), preserving backward compat.
    // Note: destination wallet ownership is not restricted — can be any customer/agent wallet
    // Do not perform direct ledger mutation; delegate to TransferService (preserves SERIALIZABLE/wallet-locking/double-entry)
    return this.transferService.createTransfer({
      sourceWalletId: String(dto.sourceWalletId).trim(),
      // INTEGRATION (integration/main-backend-frontend-20261030): main's wallet-ownership binding
      // (39a9e504, `src/wallet/wallet-ownership.ts`) is now required by `CreateTransferCommand` and
      // is asserted inside `TransferService.createTransfer` — including on the idempotency-replay
      // shortcut. This is the authenticated customer's own transfer endpoint
      // (`POST /customers/me/transfers`), so the binding is CUSTOMER_SELF derived from the session
      // principal, never from request input. Effect: the caller-supplied `sourceWalletId` can no
      // longer debit a wallet belonging to another customer (reported as "Wallet was not found" so
      // wallets cannot be enumerated). No financial rule changes: amount, currency, fee/commission
      // treatment, limits, ledger posting and the unrestricted DESTINATION wallet rule above are
      // all untouched; `assertWalletOwnership` binds only the source wallet.
      ownership: { kind: 'CUSTOMER_SELF', customerId: principal.customerId },
      destinationWalletId: resolvedDestinationWalletId,
      amountMinor: dto.amountMinor,
      currency: dto.currency,
      idempotencyKey: key,
      reference: dto.reference,
      narration: dto.narration,
    });
  }

  @Get('customers/me/transfers')
  async listTransfers(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const principal = this.requireCustomerPrincipal(req);
    const wallets = await this.walletRepository.find({
      where: { customerId: principal.customerId },
    });
    const walletIds = wallets.map((w) => w.id);
    if (walletIds.length === 0) {
      return {
        items: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false },
      };
    }
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 20;
    const normalizedPage = Number.isSafeInteger(p) && p >= 1 ? p : 1;
    const normalizedLimit = Number.isSafeInteger(l) && l >= 1 && l <= 100 ? l : 20;
    const qb = this.transferRepository
      .createQueryBuilder('transfer')
      .where('transfer.sourceWalletId IN (:...ids) OR transfer.destinationWalletId IN (:...ids)', {
        ids: walletIds,
      })
      .orderBy('transfer.createdAt', 'DESC')
      .addOrderBy('transfer.id', 'DESC')
      .skip((normalizedPage - 1) * normalizedLimit)
      .take(normalizedLimit);
    const [transfers, total] = await qb.getManyAndCount();
    const totalPages = total === 0 ? 0 : Math.ceil(total / normalizedLimit);
    // ── A25: batch counterparty resolution (avoid N+1) ──
    const counterpartyWalletIds = [
      ...new Set(
        transfers
          .map((t) => {
            const isSource = walletIds.includes(t.sourceWalletId);
            const isDest = walletIds.includes(t.destinationWalletId);
            if (isSource && !isDest) return t.destinationWalletId;
            if (!isSource && isDest) return t.sourceWalletId;
            if (isSource && isDest) return t.destinationWalletId;
            return null;
          })
          .filter((v): v is string => !!v),
      ),
    ];
    const walletMap = new Map<string, WalletAccount>();
    if (counterpartyWalletIds.length > 0) {
      const cpWallets = await this.walletRepository.find({
        where: { id: In(counterpartyWalletIds) },
      });
      for (const w of cpWallets) walletMap.set(w.id, w);
    }
    const customerIds = [...new Set([...walletMap.values()].map((w) => w.customerId))];
    const profileMap = new Map<string, CustomerProfile>();
    const contactMap = new Map<string, CustomerContactMethod>();
    if (customerIds.length > 0) {
      const profiles = await this.profileRepository.find({
        where: { customerId: In(customerIds) },
      });
      for (const p of profiles) {
        if (p.isActive && p.deletedAt === null) profileMap.set(p.customerId, p);
      }
      const contacts = await this.contactRepository.find({
        where: { customerId: In(customerIds) },
      });
      for (const c of contacts) {
        if (c.type === ContactMethodType.PHONE && !contactMap.has(c.customerId)) {
          // prefer primary, else first
          if (c.isPrimary || !contactMap.has(c.customerId)) contactMap.set(c.customerId, c);
          // if we already have a primary, don't overwrite with non-primary
          const existing = contactMap.get(c.customerId);
          if (existing && !existing.isPrimary && c.isPrimary) contactMap.set(c.customerId, c);
        }
      }
      // ensure primary preference: re-scan for primary if we stored non-primary first
      for (const c of contacts) {
        if (c.type === ContactMethodType.PHONE && c.isPrimary) contactMap.set(c.customerId, c);
      }
    }
    const items = transfers.map((t) => {
      const isSource = walletIds.includes(t.sourceWalletId);
      const isDest = walletIds.includes(t.destinationWalletId);
      let direction: string = 'UNKNOWN';
      let counterpartyWalletId: string | null = null;
      if (isSource && !isDest) {
        direction = 'SENT';
        counterpartyWalletId = t.destinationWalletId;
      } else if (!isSource && isDest) {
        direction = 'RECEIVED';
        counterpartyWalletId = t.sourceWalletId;
      } else if (isSource && isDest) {
        direction = 'INTERNAL';
        counterpartyWalletId = t.destinationWalletId;
      }
      const cpWallet = counterpartyWalletId ? (walletMap.get(counterpartyWalletId) ?? null) : null;
      const cpCustomerId = cpWallet?.customerId ?? null;
      const cpProfile = cpCustomerId ? (profileMap.get(cpCustomerId) ?? null) : null;
      const cpContact = cpCustomerId ? (contactMap.get(cpCustomerId) ?? null) : null;
      const counterparty = counterpartyWalletId
        ? {
            walletId: counterpartyWalletId,
            customerId: cpCustomerId,
            displayName: cpProfile?.displayName ?? null,
            receivingNumber: cpContact?.normalizedValue ?? cpContact?.value ?? null,
          }
        : null;
      // expose only customer-facing fields; hide journalId/ledgerAccountId/idempotency/requestHash/audit/PIN/OTP
      return {
        transferId: t.id,
        id: t.id,
        transactionType: 'WALLET_TRANSFER',
        type: 'WALLET_TRANSFER',
        direction,
        amountMinor: t.amountMinor,
        currency: t.currency,
        feeMinor: '0',
        status: t.status,
        reference: t.reference,
        narration: t.narration,
        paymentReference: t.paymentReference,
        counterparty,
        counterpartyWalletId,
        sourceWalletId: t.sourceWalletId,
        destinationWalletId: t.destinationWalletId,
        createdAt: t.createdAt,
        completedAt: t.completedAt,
        failureCode: t.failureCode,
        failureMessage: t.failureMessage,
      };
    });
    return {
      items,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
        totalPages,
        hasNextPage: normalizedPage < totalPages,
      },
    };
  }

  // Unified customer transaction history — read-model projection over transfers, funding, cash-to-cash, ledger CASH_IN/OUT
  // Financial isolation: ZERO mutations (read-only DataSource.query, no journal/transfer/funding mutation, no ledger post)
  @Get('customers/me/transactions')
  async listTransactions(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
    @Query('amount') amount?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const principal = this.requireCustomerPrincipal(req);
    return this.transactionHistoryService.listUnified({
      customerId: principal.customerId!,
      page,
      limit,
      type,
      q,
      amount,
      status,
      from,
      to,
    });
  }

  @Get('customers/me/transfers/:transferId')
  async getTransferDetail(
    @Param('transferId') transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireCustomerPrincipal(req);
    const wallets: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM wallet_accounts WHERE customer_id=$1 AND owner_class='CUSTOMER' AND wallet_owner_class(customer_id)='CUSTOMER'`,
      [principal.customerId],
    );
    const walletIds = new Set(wallets.map((w) => w.id));
    const transfer = await this.transferService.getTransfer(transferId);
    // SELF check: transfer must involve one of customer's wallets, otherwise 404 (no leakage, generic not-found)
    if (!walletIds.has(transfer.sourceWalletId) && !walletIds.has(transfer.destinationWalletId)) {
      throw new NotFoundException('Transfer not found');
    }
    const isSource = walletIds.has(transfer.sourceWalletId);
    const isDest = walletIds.has(transfer.destinationWalletId);
    if (!isSource && transfer.status !== TransferStatus.COMPLETED)
      throw new NotFoundException('Transfer not found');
    const persisted = await this.transferRepository.findOne({ where: { id: transfer.id } });
    if (!persisted) throw new NotFoundException('Transfer not found');
    const totals: Array<{ total_minor: string }> = await this.dataSource.query(
      `SELECT q.total_minor::text AS total_minor FROM wallet_transfer_quote_bindings b JOIN payment_quotes q ON q.id=b.quote_id WHERE b.transfer_id=$1`,
      [transfer.id],
    );
    let direction: string = 'UNKNOWN';
    let counterpartyWalletId: string | null = null;
    if (isSource && !isDest) {
      direction = 'SENT';
      counterpartyWalletId = transfer.destinationWalletId;
    } else if (!isSource && isDest) {
      direction = 'RECEIVED';
      counterpartyWalletId = transfer.sourceWalletId;
    } else if (isSource && isDest) {
      direction = 'INTERNAL';
      counterpartyWalletId = transfer.destinationWalletId;
    }
    // batch counterparty (single) — reuse same logic as list, but single query path for determinism
    let counterparty: {
      walletId: string;
      customerId: string | null;
      ownerType?: string | null;
      agentId?: string | null;
      displayName: string | null;
      receivingNumber: string | null;
    } | null = null;
    if (counterpartyWalletId) {
      const cpWallet = await this.walletRepository.findOne({ where: { id: counterpartyWalletId } });
      const classification: Array<{ current_class: string }> = cpWallet
        ? await this.dataSource.query(
            `SELECT wallet_owner_class(customer_id) AS current_class FROM wallet_accounts WHERE id=$1`,
            [counterpartyWalletId],
          )
        : [];
      if (
        cpWallet &&
        cpWallet.ownerClass === WalletOwnerClass.AGENT &&
        classification[0]?.current_class === 'AGENT'
      ) {
        const agents: Array<{ id: string; reference: string; receiving_number: string | null }> =
          await this.dataSource.query(
            `SELECT a.id::text AS id,a.reference,r.receiving_number FROM agents a LEFT JOIN agent_receiving_numbers r ON r.agent_id=a.id AND r.deleted_at IS NULL AND r.status='ACTIVE' WHERE a.id=$1 AND a.deleted_at IS NULL`,
            [cpWallet.customerId],
          );
        counterparty = {
          walletId: counterpartyWalletId,
          ownerType: 'AGENT',
          customerId: null,
          agentId: agents[0]?.id ?? null,
          displayName: agents[0]?.reference ?? null,
          receivingNumber: agents[0]?.receiving_number ?? null,
        };
      } else if (
        cpWallet &&
        cpWallet.ownerClass === WalletOwnerClass.CUSTOMER &&
        classification[0]?.current_class === 'CUSTOMER'
      ) {
        const cpCustomerId = cpWallet.customerId;
        const cpProfile = await this.profileRepository.findOne({
          where: { customerId: cpCustomerId, isActive: true },
        });
        const cpContacts = await this.contactRepository.find({
          where: { customerId: cpCustomerId },
        });
        const primary =
          cpContacts.find((c) => c.type === ContactMethodType.PHONE && c.isPrimary) ??
          cpContacts.find((c) => c.type === ContactMethodType.PHONE) ??
          null;
        counterparty = {
          walletId: counterpartyWalletId,
          ownerType: 'CUSTOMER',
          customerId: cpCustomerId,
          displayName: cpProfile?.displayName ?? null,
          receivingNumber: primary?.normalizedValue ?? primary?.value ?? null,
        };
      } else {
        counterparty = {
          walletId: counterpartyWalletId,
          customerId: null,
          displayName: null,
          receivingNumber: null,
        };
      }
    }
    // Return safe projection — consistent with history, hide ledger internals (journalId, ledgerAccountId, audit, requestHash, idempotency, PIN/OTP)
    return {
      id: transfer.id,
      transferId: transfer.id,
      transactionType: 'WALLET_TRANSFER',
      type: 'WALLET_TRANSFER',
      direction,
      amountMinor: transfer.amountMinor,
      currency: transfer.currency,
      feeMinor: isSource && transfer.status === TransferStatus.COMPLETED ? persisted.feeMinor : '0',
      vatMinor: isSource && transfer.status === TransferStatus.COMPLETED ? persisted.vatMinor : '0',
      totalDebitMinor: isSource ? (totals[0]?.total_minor ?? null) : null,
      status: transfer.status,
      reference: transfer.reference,
      narration: transfer.narration,
      note: transfer.narration,
      paymentReference: transfer.paymentReference,
      counterparty,
      counterpartyWalletId,
      sourceWalletId: transfer.sourceWalletId,
      destinationWalletId: transfer.destinationWalletId,
      createdAt: transfer.createdAt,
      completedAt: transfer.completedAt,
      failureCode: transfer.failureCode,
      failureMessage: transfer.failureMessage,
    };
  }

  @Get('customers/me/transactions/:transferId')
  async getTransactionDetailAlias(
    @Param('transferId') transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireCustomerPrincipal(req);
    const item = await this.transactionHistoryService.getUnifiedItem(
      principal.customerId!,
      transferId,
    );
    if (!item) throw new NotFoundException('Transaction not found');
    // Preserve the established Wallet→Wallet detail contract; other unified history
    // types use the same safe projection that produced their history row.
    if (item.type === 'WALLET_TRANSFER') {
      return this.getTransferDetail(transferId, req);
    }
    return {
      ...item,
      transactionType: item.type,
    };
  }

  // ──────────────────────────────────────────────
  // Dashboard  (identity/status/balance/receiving number/recent transactions)
  // ──────────────────────────────────────────────

  @Get('customers/me/dashboard')
  async getDashboard(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const customer = await this.customerRepository.findOne({ where: { id: principal.customerId } });
    if (!customer || customer.deletedAt !== null) throw new NotFoundException('Customer not found');
    let profile: CustomerProfile | null = null;
    try {
      profile = await this.customerService.getProfile(principal.customerId!);
    } catch {
      profile = null;
    }
    const wallets = await this.walletService.listWallets(principal.customerId);
    const receiving = await this.getReceivingIdentity(req);
    // The five latest entries of the same unified history the customer sees under History, so
    // funding and bank transfers appear here too, not only wallet-to-wallet transfers.
    const recent = await this.transactionHistoryService.listUnified({
      customerId: customer.id,
      page: 1,
      limit: 5,
    });
    return {
      identity: {
        id: customer.id,
        reference: customer.reference,
        type: customer.type,
        status: customer.status,
        kycLevel: customer.kycLevel,
        kycStatus: customer.kycStatus,
        createdAt: customer.createdAt,
      },
      profile: profile
        ? {
            id: profile.id,
            displayName: profile.displayName,
            legalName: profile.legalName,
          }
        : null,
      balance: {
        wallets: wallets.map((w) => ({
          id: w.id,
          currency: w.currency,
          status: w.status,
          balanceMinor: w.balanceMinor,
        })),
        primary: wallets.find((w) => w.currency === 'NGN') ?? null,
      },
      receivingIdentity: receiving.receivingIdentity,
      receivingNumber: receiving.receivingIdentity,
      recentTransactions: recent,
    };
  }

  // ──────────────────────────────────────────────
  // PIN / Security  (contract #10) — via existing lifecycle
  //
  // V1-CUSTOMER-05 SECURITY FIX: the PIN is a financial authorization factor
  // (it gates Wallet→Wallet transfers — see createTransfer above). The
  // original `POST customers/me/transaction-pin` unconditionally overwrote
  // an existing PIN with no proof of knowledge of the old PIN (a bare
  // authenticated session was sufficient to replace someone's PIN, e.g. via
  // a hijacked/stolen bearer token with no PIN of its own). This endpoint is
  // now CREATE-ONLY (409 if a PIN already exists). A legitimate PIN replace
  // must go through `POST customers/me/transaction-pin/change`, which
  // requires proof of the current PIN (mirrors the `customers/me/password`
  // change pattern above and the existing PIN verify/lockout machinery —
  // same MAX_FAILED_PINS=5 counter, no new counter introduced).
  // ──────────────────────────────────────────────

  @Get('customers/me/transaction-pin')
  async getTransactionPinStatus(@Req() req: AuthenticatedRequest) {
    const principal = this.requireCustomerPrincipal(req);
    const pin = await this.pinService.getTransactionPin(principal.customerId!);
    if (!pin) {
      return { status: 'NOT_SET' as const, exists: false, accountLocked: false };
    }
    return {
      status: pin.accountLocked ? ('LOCKED' as const) : ('ACTIVE' as const),
      exists: true,
      accountLocked: pin.accountLocked,
      pinVersion: pin.pinVersion,
      lastChangedAt: pin.lastChangedAt,
      failedCount: pin.failedCount,
      lockedAt: pin.lockedAt,
      lockReason: pin.lockReason,
    };
  }

  @Post('customers/me/transaction-pin')
  @HttpCode(200)
  async setTransactionPin(@Req() req: AuthenticatedRequest, @Body() dto: { pin: string }) {
    const principal = this.requireCustomerPrincipal(req);
    if (!dto?.pin || typeof dto.pin !== 'string' || !/^\d{4}$/.test(dto.pin)) {
      throw new BadRequestException('pin must be exactly 4 numeric digits');
    }
    // FIRST-TIME CREATION ONLY — a customer who already has a PIN (active or
    // locked) must use the change endpoint, which proves knowledge of the
    // current PIN before replacing it. This closes the unconditional
    // overwrite vulnerability at the root without touching the storage layer.
    const existing = await this.pinService.getTransactionPin(principal.customerId!);
    if (existing) {
      throw new ConflictException(
        'A Transaction PIN already exists for this account. Use customers/me/transaction-pin/change to replace it.',
      );
    }
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = pbkdf2Sync(dto.pin, salt, iterations, 32, 'sha256');
    const pinHash = `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    const result = await this.pinService.setTransactionPin(principal.customerId!, {
      pinHash,
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: principal.customerId!,
      createOnly: true,
    });
    return {
      customerId: result.customerId,
      pinVersion: result.pinVersion,
      updatedAt: result.lastChangedAt,
    };
  }

  // KNOWN-PIN CHANGE (V1-CUSTOMER-05). Requires proof of the existing PIN.
  // Reuses CustomerTransactionPinService.verifyTransactionPin — the SAME
  // MAX_FAILED_PINS=5 lockout counter used by Wallet→Wallet authorization —
  // so a brute-force attempt against this endpoint locks the PIN exactly as
  // it would against a transfer, and a locked PIN cannot be changed (cannot
  // bypass lockout via "change"). FORGOTTEN/LOCKED recovery is intentionally
  // NOT implemented here: V1 has no secure channel (OTP/support-verified) to
  // prove identity independently of the PIN itself, so an ordinary
  // authenticated session must not be allowed to reset a locked PIN. The
  // customer must contact support; this is a known, documented limitation,
  // not a silent gap (see docs/V1/V1-CUSTOMER-05-TRANSACTION-PIN-SECURITY-01.md).
  @Post('customers/me/transaction-pin/change')
  @HttpCode(200)
  async changeTransactionPin(
    @Req() req: AuthenticatedRequest,
    @Body() dto: { currentPin: string; newPin: string },
  ) {
    const principal = this.requireCustomerPrincipal(req);
    const currentPin = dto?.currentPin;
    const newPin = dto?.newPin;
    if (typeof currentPin !== 'string' || !/^\d{4,12}$/.test(currentPin)) {
      throw new BadRequestException('currentPin must be 4-12 digits');
    }
    // ARENA 20: newly issued transaction PINs are exactly four numeric digits.
    // currentPin keeps 4-12 so pre-transition PINs can still prove knowledge and be replaced.
    if (typeof newPin !== 'string' || !/^\d{4}$/.test(newPin)) {
      throw new BadRequestException('newPin must be exactly 4 numeric digits');
    }
    if (currentPin === newPin) {
      throw new BadRequestException('newPin must be different from currentPin');
    }
    const existing = await this.pinService.getTransactionPin(principal.customerId!);
    if (!existing) {
      throw new BadRequestException(
        'No Transaction PIN is set for this account. Use customers/me/transaction-pin to create one.',
      );
    }
    if (existing.accountLocked) {
      // Cannot bypass lockout via the change flow — recovery requires support (no in-app bypass).
      throw new UnauthorizedException(
        'Transaction PIN is locked due to too many failed attempts. Contact support to proceed.',
      );
    }
    const verifier = {
      verify: (candidate: string, _alg: string, hash: string) => {
        try {
          const parts = hash.split('$');
          if (parts.length !== 5 || parts[0]?.toUpperCase() !== 'PBKDF2')
            return { verified: false };
          const digest = (parts[1]?.toLowerCase() as 'sha256' | 'sha512') ?? 'sha256';
          const iter = Number(parts[2]);
          const salt = Buffer.from(parts[3] ?? '', 'base64url');
          const expected = Buffer.from(parts[4] ?? '', 'base64url');
          if (!salt.length || !expected.length || !Number.isSafeInteger(iter) || iter <= 0)
            return { verified: false };
          const derived = pbkdf2Sync(candidate, salt, iter, expected.length, digest);
          if (derived.length !== expected.length) return { verified: false };
          return { verified: timingSafeEqual(derived, expected) };
        } catch {
          return { verified: false };
        }
      },
    };
    // Proof of knowledge of the CURRENT PIN — same verify/lockout path used
    // for Wallet→Wallet authorization (increments the same failedCount,
    // same 5-attempt lockout, same PIN_FAILED/PIN_VERIFIED audit events).
    const outcome = await this.pinService.verifyTransactionPin(
      principal.customerId!,
      { pin: currentPin, actor: principal.customerId! },
      verifier,
    );
    if (!outcome.verified) {
      if (outcome.locked || outcome.failureReason === 'PIN_LOCKED') {
        throw new UnauthorizedException(
          'Transaction PIN is now locked due to too many failed attempts. Contact support to proceed.',
        );
      }
      throw new UnauthorizedException('Current PIN is incorrect');
    }
    // Current PIN proven — rotate to the new PIN (PBKDF2, fresh salt). This
    // reuses setTransactionPin's existing UPDATE branch, which also resets
    // failedCount/accountLocked to a clean state and writes a PIN_ROTATED
    // audit event — no new storage logic required.
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = pbkdf2Sync(newPin, salt, iterations, 32, 'sha256');
    const pinHash = `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    const result = await this.pinService.setTransactionPin(principal.customerId!, {
      pinHash,
      hashAlgorithm: 'PBKDF2',
      pinVersion: existing.pinVersion + 1,
      actor: principal.customerId!,
    });
    return {
      customerId: result.customerId,
      pinVersion: result.pinVersion,
      updatedAt: result.lastChangedAt,
    };
  }

  @Post('customers/me/transaction-pin/verify')
  @HttpCode(200)
  async verifyTransactionPin(@Req() req: AuthenticatedRequest, @Body() dto: { pin: string }) {
    const principal = this.requireCustomerPrincipal(req);
    if (!dto?.pin || typeof dto.pin !== 'string' || !/^\d{4,12}$/.test(dto.pin)) {
      return { verified: false, reason: 'INVALID_FORMAT' };
    }
    const verifier = {
      verify: (pin: string, _alg: string, hash: string) => {
        try {
          const parts = hash.split('$');
          if (parts.length !== 5 || parts[0]?.toUpperCase() !== 'PBKDF2')
            return { verified: false };
          const digest = parts[1]?.toLowerCase() as 'sha256' | 'sha512';
          const iter = Number(parts[2]);
          const salt = Buffer.from(parts[3] ?? '', 'base64url');
          const expected = Buffer.from(parts[4] ?? '', 'base64url');
          if (!salt.length || !expected.length) return { verified: false };
          const derived = pbkdf2Sync(pin, salt, iter, expected.length, digest);
          if (derived.length !== expected.length) return { verified: false };
          return { verified: timingSafeEqual(derived, expected) };
        } catch {
          return { verified: false };
        }
      },
    };
    const outcome = await this.pinService.verifyTransactionPin(
      principal.customerId!,
      { pin: dto.pin, actor: principal.customerId! },
      verifier,
    );
    if (outcome.verified) return { verified: true };
    return {
      verified: false,
      reason: outcome.failureReason ?? 'MISMATCH',
      locked: outcome.locked ?? false,
    };
  }

  // ──────────────────────────────────────────────
  // Helpers
  // ──────────────────────────────────────────────

  private requireCustomerPrincipal(req: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'CUSTOMER' || !principal.customerId) {
      throw new UnauthorizedException('Customer authentication required');
    }
    return principal;
  }

  private extractToken(req: AuthenticatedRequest): string | undefined {
    const header = req.headers.authorization;
    if (typeof header !== 'string') return undefined;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    return match?.[1];
  }

  /** House PBKDF2 encoding convention (same format + parameters as the runtime verifier
   *  and the workforce issuance controller). Plaintext arguments are never logged. */
  private pbkdf2PasswordHash(password: string): string {
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
    return `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  }
}
