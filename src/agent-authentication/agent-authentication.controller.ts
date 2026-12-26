import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';

import { Agent } from '../agent/agent.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { AgentAuthenticationService } from './agent-authentication.service';
import { AgentAuthenticationExecutionService } from './agent-authentication-execution.service';
import {
  AgentAuthenticationSessionService,
  DEFAULT_AGENT_SESSION_AUDIENCE,
} from './agent-authentication-session.service';
import { AgentPasswordHashVerificationService } from './agent-password-hash-verification.service';
import { AgentLoginDto } from './dto/agent-login.dto';
import { SetTransactionPinDto } from './dto/set-transaction-pin.dto';
import { RotateInitialCredentialDto } from './dto/rotate-initial-credential.dto';
import { VerifyTransactionPinDto } from './dto/verify-transaction-pin.dto';
import { ChangeTransactionPinDto } from './dto/change-transaction-pin.dto';
import { AgentPasswordHashAlgorithm } from './agent-authentication.enums';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('agents')
export class AgentAuthenticationController {
  constructor(
    @InjectRepository(Agent)
    private readonly agentRepository: Repository<Agent>,
    private readonly agentAuthenticationService: AgentAuthenticationService,
    private readonly executionService: AgentAuthenticationExecutionService,
    private readonly sessionService: AgentAuthenticationSessionService,
    private readonly verificationService: AgentPasswordHashVerificationService,
  ) {}

  @Post('sessions')
  @HttpCode(200)
  async login(@Body() dto: AgentLoginDto) {
    const agentId = await this.findAgentId(dto.agentId);
    const result = await this.executionService.authenticate({
      agentId,
      password: dto.password,
      actor: agentId,
    });
    if (!result.authenticated) {
      throw new UnauthorizedException('Invalid credentials');
    }
    // V1-AGENT-CREDENTIALS-01 — workforce-issued temporary credentials must be rotated
    // before any session exists. Verification succeeded, but NO session is issued.
    if (result.rotationRequired === true) {
      return {
        rotationRequired: true,
        agentId: result.agentId,
      };
    }
    const session = await this.sessionService.issue({
      authentication: result,
      actor: result.agentId,
      audience: DEFAULT_AGENT_SESSION_AUDIENCE,
    });
    // Return minimal safe payload — no hashes, no raw credential, no PIN
    return {
      accessToken: session.accessToken,
      tokenType: session.tokenType,
      expiresAt: session.expiresAt,
      agentId: session.principal.agentId,
      sessionId: session.sessionId,
    };
  }

  @Post('login')
  @HttpCode(200)
  async loginAlias(@Body() dto: AgentLoginDto) {
    return this.login(dto);
  }

  @Post('sessions/logout')
  @HttpCode(200)
  async logout(@Req() req: AuthenticatedRequest) {
    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }
    const principal = req.authorizationPrincipal;
    const actor = principal?.agentId ?? 'unknown-agent';
    await this.sessionService.revoke({ token, actor, reason: 'Agent logout' });
    return { revoked: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logoutAlias(@Req() req: AuthenticatedRequest) {
    return this.logout(req);
  }

  @Get('me')
  async getMe(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const agent = await this.agentRepository.findOne({ where: { id: principal.agentId } });
    if (!agent || agent.deletedAt !== null) {
      throw new UnauthorizedException('Agent not found');
    }
    // Never return passwordHash, PIN hash, tokenHash, etc.
    return {
      id: agent.id,
      reference: agent.reference,
      status: agent.status,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    };
  }

  @Post('credentials/rotate')
  @HttpCode(200)
  async rotateInitialCredential(@Body() dto: RotateInitialCredentialDto) {
    // Unauthenticated rotate surface (registry: AGENT_LOGIN mode — the Agent holds no session
    // yet). Step 1: prove the current (temporary) password through the REAL authentication
    // execution path (lockout/failed-attempt accounting intact).
    const agentId = await this.findAgentId(dto.agentId);
    const auth = await this.executionService.authenticate({
      agentId: agentId,
      password: dto.currentPassword,
      actor: agentId,
    });
    if (!auth.authenticated || !auth.credentialId) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (auth.rotationRequired !== true) {
      // Rotation is only for workforce-issued temporary credentials; normal credentials
      // are not rotated through this surface (no second password-management path invented).
      throw new ForbiddenException('Credential rotation is not pending');
    }
    if (dto.newPasscode === dto.currentPassword) {
      throw new BadRequestException('The new passcode must differ from the current credential');
    }
    // Hash server-side with the module's established PBKDF2 convention (same as PIN setter).
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = this.pbkdf2Hash(dto.newPasscode, salt, iterations);
    const newHash = `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    const credential = await this.agentAuthenticationService.rotateInitialPassword(
      agentId,
      auth.credentialId,
      {
        expectedPasswordVersion: auth.passwordVersion,
        passwordHash: newHash,
        hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
        actor: agentId,
      },
    );
    // Post-rotation, issue the Agent's first real session (login completes here).
    const session = await this.sessionService.issue({
      authentication: {
        authenticated: true,
        agentId: agentId,
        credentialId: credential.id,
        passwordVersion: credential.passwordVersion,
      },
      actor: agentId,
      audience: DEFAULT_AGENT_SESSION_AUDIENCE,
    });
    return {
      accessToken: session.accessToken,
      tokenType: session.tokenType,
      expiresAt: session.expiresAt,
      agentId: session.principal.agentId,
      sessionId: session.sessionId,
    };
  }

  @Get('me/transaction-pin')
  async getTransactionPinStatus(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const pin = await this.agentAuthenticationService.getTransactionPin(principal.agentId!);
    if (!pin) {
      return {
        status: 'NOT_SET' as const,
        exists: false,
        accountLocked: false,
      };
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

  // ──────────────────────────────────────────────
  // V1-AGENT-05 SECURITY FIX: the Agent Transaction PIN is a financial
  // authorization factor — it gates Cash-In, Cash-Out and Cash-to-Cash
  // (see AgentTransactionAuthorizationService.authorize, consumed by
  // AgentCashInService / AgentCashOutService / AgentCashToCashService).
  // The endpoint below originally UPSERTED unconditionally: any authenticated
  // Agent session (e.g. a hijacked/stolen bearer token) could silently
  // overwrite an existing PIN — including a LOCKED one — with no proof of
  // knowledge of the old PIN. This is now CREATE-ONLY (409 if a PIN already
  // exists, locked or active). A legitimate PIN replacement must go through
  // `POST agents/me/transaction-pin/change`, which requires proof of the
  // current PIN via the SAME verify/lockout machinery already used for
  // transaction authorization (no second hashing/lockout system introduced).
  // ──────────────────────────────────────────────

  @Post('me/transaction-pin')
  @HttpCode(200)
  async setTransactionPin(@Req() req: AuthenticatedRequest, @Body() dto: SetTransactionPinDto) {
    const principal = this.requireAgentPrincipal(req);
    // PIN is numeric? Allow 4-6 digits but DTO already validates length; enforce numeric
    if (!/^\d{4,12}$/.test(dto.pin)) {
      throw new UnauthorizedException('Invalid PIN format');
    }
    // FIRST-TIME CREATION ONLY — an Agent who already has a PIN (active or
    // locked) must use the change endpoint, which proves knowledge of the
    // current PIN before replacing it. This closes the unconditional
    // overwrite vulnerability at the root without touching the storage layer.
    const existing = await this.agentAuthenticationService.getTransactionPin(principal.agentId!);
    if (existing) {
      throw new ConflictException(
        'A Transaction PIN already exists for this agent. Use agents/me/transaction-pin/change to replace it.',
      );
    }
    // Hash PIN using same scheme as password: PBKDF2
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = this.pbkdf2Hash(dto.pin, salt, iterations);
    const pinHash = `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    const result = await this.agentAuthenticationService.setTransactionPin(principal.agentId!, {
      pinHash,
      hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
      pinVersion: 1,
      createOnly: true,
      actor: principal.agentId!,
    });
    // Never return pin or pinHash
    return {
      agentId: result.agentId,
      pinVersion: result.pinVersion,
      updatedAt: result.lastChangedAt,
    };
  }

  // KNOWN-PIN CHANGE (V1-AGENT-05). Requires proof of the existing PIN.
  // Reuses AgentAuthenticationService.verifyTransactionPin — the SAME
  // MAX_FAILED_PINS=5 lockout counter used by Cash-In/Cash-Out/Cash-to-Cash
  // authorization — so a brute-force attempt against this endpoint locks the
  // PIN exactly as it would against a real financial transaction, and a
  // locked PIN cannot be changed (cannot bypass lockout via "change").
  // FORGOTTEN/LOCKED recovery is intentionally NOT implemented here: V1 has
  // no secure channel (independent of the PIN itself) to prove an Agent's
  // identity, so an ordinary authenticated session must not be allowed to
  // reset a locked PIN. The Agent must contact support; this is a known,
  // documented limitation, not a silent gap (see
  // docs/V1/V1-AGENT-05-TRANSACTION-PIN-SECURITY-01.md).
  @Post('me/transaction-pin/change')
  @HttpCode(200)
  async changeTransactionPin(
    @Req() req: AuthenticatedRequest,
    @Body() dto: ChangeTransactionPinDto,
  ) {
    const principal = this.requireAgentPrincipal(req);
    const agentId = principal.agentId!;
    if (!/^\d{4,12}$/.test(dto.currentPin)) {
      throw new UnauthorizedException('Invalid PIN format');
    }
    if (!/^\d{4,12}$/.test(dto.newPin)) {
      throw new UnauthorizedException('Invalid PIN format');
    }
    if (dto.currentPin === dto.newPin) {
      throw new BadRequestException('newPin must be different from currentPin');
    }
    const salt = randomBytes(16);
    const iterations = 10000;
    const derived = this.pbkdf2Hash(dto.newPin, salt, iterations);
    const outcome = await this.agentAuthenticationService.changeTransactionPin(
      agentId,
      dto.currentPin,
      {
        pinHash: `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`,
        hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
        pinVersion: 1,
        actor: agentId,
      },
      this.verificationService,
    );
    if (!outcome.verified || !outcome.pin) {
      if (outcome.locked)
        throw new ForbiddenException(
          'Transaction PIN is locked due to too many failed attempts. Contact support to proceed.',
        );
      if (outcome.failureReason === 'PIN_NOT_FOUND')
        throw new BadRequestException('No Transaction PIN is set for this agent.');
      throw new UnauthorizedException('Current PIN is incorrect');
    }
    const result = outcome.pin;
    // Never return pin or pinHash
    return {
      agentId: result.agentId,
      pinVersion: result.pinVersion,
      updatedAt: result.lastChangedAt,
    };
  }

  @Post('me/transaction-pin/verify')
  @HttpCode(200)
  async verifyTransactionPin(
    @Req() req: AuthenticatedRequest,
    @Body() dto: VerifyTransactionPinDto,
  ) {
    const principal = this.requireAgentPrincipal(req);
    if (!/^\d{4,12}$/.test(dto.pin)) {
      return { verified: false, reason: 'INVALID_FORMAT' };
    }
    const outcome = await this.agentAuthenticationService.verifyTransactionPin(
      principal.agentId!,
      { pin: dto.pin, actor: principal.agentId! },
      this.verificationService,
    );
    // Never return hash
    if (outcome.verified) {
      return { verified: true };
    }
    return {
      verified: false,
      reason: outcome.failureReason ?? 'MISMATCH',
      locked: outcome.locked ?? false,
    };
  }

  private requireAgentPrincipal(req: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId) {
      throw new UnauthorizedException('Agent authentication required');
    }
    return principal;
  }

  private extractToken(req: AuthenticatedRequest): string | undefined {
    const header = req.headers.authorization;
    if (typeof header !== 'string') return undefined;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    return match?.[1];
  }

  /**
   * Agents sign in with their agent number (953339 or AGT953339) or the phone number they have
   * confirmed. Anything that matches nobody becomes an id nobody has, so a wrong number and a wrong
   * passcode are answered in exactly the same way.
   */
  private async findAgentId(typed: string): Promise<string> {
    const value = typed.trim();
    if (UUID.test(value)) return value.toLowerCase();
    const digits = value.replace(/[\s-]/g, '');
    const phone = /^(?:\+?234|0)([789]\d{9})$/.exec(digits);
    const rows = await this.agentRepository.manager.query<Array<{ id: string }>>(
      phone
        ? `SELECT DISTINCT a.id FROM agent_verified_phone_contacts p JOIN agents a ON a.id=p.agent_id
            WHERE p.canonical_phone=$1 AND p.revoked_at IS NULL AND a.deleted_at IS NULL LIMIT 2`
        : `SELECT a.id FROM agents a
            WHERE upper(a.reference)=$1 AND a.deleted_at IS NULL LIMIT 2`,
      [phone ? phone[1] : /^\d+$/.test(digits) ? `AGT${digits}` : digits.toUpperCase()],
    );
    return rows.length === 1 ? rows[0]!.id : randomUUID();
  }

  private pbkdf2Hash(pin: string, salt: Buffer, iterations: number): Buffer {
    return pbkdf2Sync(pin, salt, iterations, 32, 'sha256');
  }
}
