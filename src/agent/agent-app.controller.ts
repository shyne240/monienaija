import {
  Controller,
  Get,
  NotFoundException,
  Param,
  BadRequestException,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { Agent } from './agent.entity';
import { AgentClass } from './agent-class.entity';
import { AgentReceivingNumberService } from './agent-receiving-number.service';
import { IdentityEligibilityService } from './identity-eligibility.service';
import { RecipientResolutionService } from './recipient-resolution.service';
import { AgentServiceCapabilityService } from './agent-service-capability.service';
import { OutletService } from '../outlet/outlet.service';
import { TerminalService } from '../outlet/terminal.service';
import { WalletService } from '../wallet/wallet.service';
import { AgentTransactionHistoryService } from './agent-transaction-history.service';
import { AgentLimitViewService } from './agent-limit-view.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { AgentService } from './agent-service.enum';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('agents/me')
export class AgentAppController {
  constructor(
    @InjectRepository(Agent)
    private readonly agentRepository: Repository<Agent>,
    @InjectRepository(AgentClass)
    private readonly agentClassRepository: Repository<AgentClass>,
    private readonly receivingNumberService: AgentReceivingNumberService,
    private readonly capabilityService: AgentServiceCapabilityService,
    private readonly outletService: OutletService,
    private readonly terminalService: TerminalService,
    private readonly walletService: WalletService,
    private readonly transactionHistoryService: AgentTransactionHistoryService,
    private readonly recipientResolution: RecipientResolutionService,
    private readonly limitViewService: AgentLimitViewService,
    private readonly identityEligibility: IdentityEligibilityService,
    private readonly dataSource: DataSource,
  ) {}

  @Get('transfer-recipient')
  async resolveTransferRecipient(
    @Req() req: AuthenticatedRequest,
    @Query('identifier') identifier: string,
    @Query('currency') currency: string,
  ) {
    this.requireAgentPrincipal(req);
    return this.recipientResolution.resolveForWalletTransfer(identifier, currency);
  }

  /**
   * A086 — advisory identity-eligibility preflight on the SAME authorized beneficiary-resolution
   * path. It adds no new route family and no new lookup surface: entitlement, recipient binding and
   * service scope are enforced exactly as they already are for `transfer-recipient`.
   *
   * What it adds is a tri-state answer the Agent can act on before spending an OTP:
   *   ELIGIBLE · INELIGIBLE · UNABLE_TO_DETERMINE
   *
   * It is ADVISORY. It never authorizes anything: settlement re-runs the very same predicate inside
   * its own transaction under row locks, so a preflight answer that is stale by submission time is
   * caught there. In particular this response must never be treated as permission to hand over
   * cash.
   */
  @Get('transfer-recipient/identity-eligibility')
  async resolveIdentityEligibility(
    @Req() req: AuthenticatedRequest,
    @Query('identifier') identifier: string,
    @Query('redemptionMethod') redemptionMethod: string,
  ) {
    // Entitlement assertion: throws 401 for a non-Agent principal before anything is resolved.
    this.requireAgentPrincipal(req);

    if (redemptionMethod !== 'CUSTOMER_WALLET' && redemptionMethod !== 'AGENT_CASH') {
      throw new BadRequestException('redemptionMethod must be CUSTOMER_WALLET or AGENT_CASH');
    }

    // Entitlement + recipient binding + scope, all reuse: this resolves the identifier through the
    // same authoritative resolver the transfer path uses. It cannot be pointed at an arbitrary
    // customer id, so an Agent cannot probe identities that are not registered recipients.
    const recipient = await this.recipientResolution.resolveForWalletTransfer(identifier, 'NGN');
    if (recipient.ownerType !== 'CUSTOMER') {
      throw new BadRequestException('Identity eligibility applies to Customer beneficiaries only');
    }

    const eligibility = await this.identityEligibility.evaluate(
      this.dataSource.manager,
      recipient.ownerId,
      redemptionMethod,
      'PREFLIGHT',
    );

    // Minimum disclosure: a verdict, a coarse rule code, and the recipient the caller already
    // resolved. No assessment, assessor, status enum, timestamp, document, BVN or NIN.
    return {
      ownerType: recipient.ownerType,
      receivingNumber: recipient.receivingNumber,
      display: recipient.display,
      redemptionMethod,
      eligibility: {
        verdict: eligibility.verdict,
        reason: eligibility.reason,
        checkedAt: new Date().toISOString(),
        advisory: true as const,
      },
    };
  }

  // V1-AGENT-HISTORY-01 — unified read-only agent transaction history (customer-history contract).
  @Get('transactions')
  async listTransactions(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
  ) {
    const principal = this.requireAgentPrincipal(req);
    return this.transactionHistoryService.listUnified({
      agentId: principal.agentId!,
      page,
      limit,
      type,
    });
  }

  @Get('profile')
  async getProfile(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const agent = await this.agentRepository.findOne({ where: { id: principal.agentId } });
    if (!agent || agent.deletedAt !== null) throw new NotFoundException('Agent not found');
    const agentClass = agent.agentClassId
      ? await this.agentClassRepository.findOne({ where: { id: agent.agentClassId } })
      : null;
    const named = agent.originApplicationId
      ? await this.dataSource.query<Array<{ name: string | null }>>(
          `SELECT business_name AS name FROM agent_applications WHERE id=$1`,
          [agent.originApplicationId],
        )
      : [];
    return {
      id: agent.id,
      reference: agent.reference,
      name: named[0]?.name?.trim() || null,
      status: agent.status,
      agentClassId: agent.agentClassId,
      agentClass: agentClass
        ? {
            id: agentClass.id,
            reference: agentClass.reference,
            code: agentClass.code,
            name: agentClass.name,
            isActive: agentClass.isActive,
          }
        : null,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    };
  }

  @Get('capabilities')
  async getCapabilities(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const services = [
      AgentService.WALLET_TRANSFER,
      AgentService.CASH_IN,
      AgentService.CASH_OUT,
      AgentService.CASH_TO_CASH,
      AgentService.AGENT_FUNDING,
      AgentService.AGENT_DEFUNDING,
      // ARENA 5 agent-initiated external bank transfer (POST /agents/me/banking/bank-transfers)
      // is capability-gated server-side; the projection must report it so fail-closed clients
      // (Agent Mobile home gating) can surface the journey exactly when it is permitted.
      AgentService.EXTERNAL_BANK_TRANSFER,
    ];
    const results = await Promise.all(
      services.map((svc) =>
        this.capabilityService.evaluateWithPrincipal(principal.agentId!, svc, principal),
      ),
    );
    const permitted = results.filter((r) => r.allowed).map((r) => r.canonicalService);
    return {
      agentId: principal.agentId,
      permittedServices: permitted,
      evaluations: results.map((r) => ({
        service: r.service,
        canonicalService: r.canonicalService,
        allowed: r.allowed,
        reason: r.reason,
      })),
    };
  }

  @Get('financial-position')
  async getFinancialPosition(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    // Ledger-derived balance via WalletService (source of truth)
    const wallets = await this.walletService.listWallets(principal.agentId);
    const ngnWallet = wallets.find((w) => w.currency === 'NGN');
    if (!ngnWallet) {
      return {
        agentId: principal.agentId,
        currency: 'NGN',
        balanceMinor: '0',
        availableBalanceMinor: '0',
        walletExists: false,
      };
    }
    // Balance already ledger-derived via WalletService.toView -> ledgerService.getAccountBalance
    return {
      agentId: principal.agentId,
      currency: ngnWallet.currency,
      balanceMinor: ngnWallet.balanceMinor,
      availableBalanceMinor: ngnWallet.balanceMinor,
      walletExists: true,
      walletId: ngnWallet.id,
      ledgerAccountId: ngnWallet.ledgerAccountId,
      status: ngnWallet.status,
    };
  }

  // Agent limits view (mirrors V1-CUSTOMER-08 customers/me/limits): read-only,
  // SELF-only projection of the authoritative limit-catalog configuration and
  // window usage that already governs this agent's float operations. Enforcement
  // stays exclusively in LimitEnforcementService inside each financial transaction;
  // this route never writes usage and never leaks internal policy identifiers.
  @Get('limits')
  async getMyLimits(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    return this.limitViewService.getMyLimits(principal.agentId!);
  }

  @Get('receiving-number')
  async getReceivingNumber(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const view = await this.receivingNumberService.getByAgentId(principal.agentId!);
    if (!view) {
      return { agentId: principal.agentId, receivingNumber: null, status: 'NONE' };
    }
    return view;
  }

  @Get('outlets')
  async listOutlets(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    // Reuse OutletService.listByAgent but filter via service's check; it will throw if agent not found
    const outlets = await this.outletService.listByAgent(principal.agentId!);
    // Return safe projection (no audit internals)
    return outlets.map((o) => ({
      id: o.id,
      agentId: o.agentId,
      reference: o.reference,
      code: o.code,
      name: o.name,
      displayName: o.displayName,
      status: o.status,
      addressLine: o.addressLine,
      city: o.city,
      state: o.state,
      country: o.country,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }));
  }

  @Get('outlets/:outletId')
  async getOutlet(@Param('outletId') outletId: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const outlet = await this.outletService.getById(outletId);
    if (outlet.agentId !== principal.agentId) throw new NotFoundException('Outlet not found');
    return {
      id: outlet.id,
      agentId: outlet.agentId,
      reference: outlet.reference,
      code: outlet.code,
      name: outlet.name,
      displayName: outlet.displayName,
      status: outlet.status,
      addressLine: outlet.addressLine,
      city: outlet.city,
      state: outlet.state,
      country: outlet.country,
      createdAt: outlet.createdAt,
      updatedAt: outlet.updatedAt,
    };
  }

  @Get('terminals')
  async listTerminals(@Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const terminals = await this.terminalService.listByAgent(principal.agentId!);
    return terminals.map((t) => ({
      id: t.id,
      agentId: t.agentId,
      outletId: t.outletId,
      reference: t.reference,
      code: t.code,
      label: t.label,
      status: t.status,
      serialNumber: t.serialNumber,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));
  }

  @Get('terminals/:terminalId')
  async getTerminal(@Param('terminalId') terminalId: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireAgentPrincipal(req);
    const terminal = await this.terminalService.getById(terminalId);
    if (terminal.agentId !== principal.agentId) throw new NotFoundException('Terminal not found');
    return {
      id: terminal.id,
      agentId: terminal.agentId,
      outletId: terminal.outletId,
      reference: terminal.reference,
      code: terminal.code,
      label: terminal.label,
      status: terminal.status,
      serialNumber: terminal.serialNumber,
      createdAt: terminal.createdAt,
      updatedAt: terminal.updatedAt,
    };
  }

  private requireAgentPrincipal(req: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId) {
      throw new UnauthorizedException('Agent authentication required');
    }
    return principal;
  }
}
