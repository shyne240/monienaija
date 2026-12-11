import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Optional,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { AuthorizationService } from '../authorization/authorization.service';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { ServicingTargetLookupService } from '../institution/servicing-target-lookup.service';
import { SupportService } from './support.service';
import { SupportAssigneeDirectoryService } from './support-assignees.service';
import { SupportTicketStatus } from './support.enums';
import { AssignSupportTicketDto } from './dto/assign-support-ticket.dto';
import { UpdateSupportTicketStatusDto } from './dto/update-support-ticket-status.dto';
import { ReopenSupportTicketDto } from './dto/reopen-support-ticket.dto';
import { CreateSupportTicketMessageDto } from './dto/create-support-ticket-message.dto';
import { CreateInternalSupportTicketDto } from './dto/create-internal-support-ticket.dto';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('internal/support')
export class SupportInternalController {
  constructor(
    private readonly supportService: SupportService,
    private readonly assignees: SupportAssigneeDirectoryService,
    private readonly auth: AuthorizationService,
    private readonly targets: ServicingTargetLookupService,
    @Optional() private readonly institutionScope?: InstitutionWorkforceScopeService,
  ) {}

  @Get('agent-options')
  @Header('Cache-Control', 'no-store')
  async agentOptions(@Req() req: AuthenticatedRequest, @Query('search') search?: string) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    if (principal.readOnlyPrincipal)
      throw new ForbiddenException('Ticket creation permission required');
    return this.targets.search('agent', principal, search);
  }

  /**
   * Staff picker for ticket assignment. Only principals that hold an active
   * `customer.manage_support_case` grant inside the caller's institution scope are returned —
   * the same rule `assign` enforces, so the picker cannot offer a choice the server would refuse.
   */
  @Get('assignable-staff')
  @Header('Cache-Control', 'no-store')
  async assignableStaff(
    @Req() req: AuthenticatedRequest,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    if (principal.readOnlyPrincipal) {
      throw new ForbiddenException('Ticket assignment requires write access');
    }
    return this.assignees.list(principal, {
      search: search || undefined,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  }

  @Get('tickets')
  async list(
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('category') category?: string,
    @Query('customerId') customerId?: string,
    @Query('agentId') agentId?: string,
    @Query('assignedTo') assignedTo?: string,
    @Query('search') search?: string,
    @Query('institutionId') institutionId?: string,
    @Query('sortBy') sortBy?: string,
    @Req() req?: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req!);
    await this.requireFunction(req!, 'customer.manage_support_case');
    const page = Math.max(1, Number.parseInt(pageRaw ?? '1', 10) || 1);
    const rawLimit = Number.parseInt(limitRaw ?? '20', 10) || 20;
    const limit = Math.min(100, Math.max(1, rawLimit));
    const recordScope = this.institutionScope
      ? await this.institutionScope.resolveCustomerRecordScope(principal, institutionId)
      : undefined;
    return this.supportService.listForInternal(page, limit, {
      status: status || undefined,
      priority: priority || undefined,
      category: category || undefined,
      customerId: customerId || undefined,
      agentId: agentId || undefined,
      assignedTo: assignedTo || undefined,
      search: search || undefined,
      sortBy: sortBy || undefined,
      recordScope,
    });
  }

  @Post('tickets')
  async create(
    @Body() dto: CreateInternalSupportTicketDto,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Headers('Idempotency-Key') idempotencyKeyHeader2: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    if (this.institutionScope) {
      // A second, authorized link must not make a foreign target selectable at write time.
      // Retain the existing scope check for single-target and unlinked operational tickets.
      if (dto.targetCustomerId && dto.targetAgentId) {
        await this.institutionScope.assertCanAccessCustomerRecord(principal, dto.targetCustomerId);
      }
      await this.institutionScope.assertCanAccessSupportTicketRecord(principal, {
        customerId: dto.targetAgentId ? null : (dto.targetCustomerId ?? null),
        agentId: dto.targetAgentId ?? null,
      });
    }
    const idempotencyKey = idempotencyKeyHeader?.trim() || idempotencyKeyHeader2?.trim() || null;
    return this.supportService.createTicket({
      subject: dto.subject,
      category: dto.category,
      description: dto.description,
      priority: dto.priority,
      fundingRequestId: dto.fundingRequestId ?? null,
      relatedTransferId: dto.relatedTransferId ?? null,
      targetCustomerId: dto.targetCustomerId ?? null,
      targetAgentId: dto.targetAgentId ?? null,
      idempotencyKey,
      principal,
    });
  }

  @Get('tickets/:id')
  async getOne(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    const ticket = await this.supportService.getForInternal(id);
    if (this.institutionScope) {
      await this.institutionScope.assertCanAccessSupportTicketRecord(principal, {
        customerId: ticket.customerId,
        agentId: ticket.agentId,
      });
    }
    return ticket;
  }

  @Post('tickets/:id/assign')
  async assign(
    @Param('id') id: string,
    @Body() dto: AssignSupportTicketDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.assignTicket({
      ticketId: id,
      assignedTo: dto.assignedTo,
      principal,
      version: dto.version,
    });
  }

  @Post('tickets/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateSupportTicketStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.updateStatus({
      ticketId: id,
      status: dto.status,
      principal,
      version: dto.version,
    });
  }

  @Post('tickets/:id/resolve')
  async resolve(
    @Param('id') id: string,
    @Body() dto: { version?: number },
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.updateStatus({
      ticketId: id,
      status: SupportTicketStatus.RESOLVED,
      principal,
      version: dto?.version,
    });
  }

  @Post('tickets/:id/close')
  async close(
    @Param('id') id: string,
    @Body() dto: { version?: number },
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.updateStatus({
      ticketId: id,
      status: SupportTicketStatus.CLOSED,
      principal,
      version: dto?.version,
    });
  }

  /**
   * A15 — reopen a RESOLVED complaint. Same function gate and institution scope as every other
   * support mutation; the reason is mandatory and lands in the audit event. CLOSED stays terminal.
   */
  @Post('tickets/:id/reopen')
  async reopen(
    @Param('id') id: string,
    @Body() dto: ReopenSupportTicketDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.reopenTicket({
      ticketId: id,
      reason: dto.reason,
      principal,
      version: dto.version,
    });
  }

  @Post('tickets/:id/messages')
  async addMessage(
    @Param('id') id: string,
    @Body() dto: CreateSupportTicketMessageDto,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Headers('Idempotency-Key') idempotencyKeyHeader2: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    const idempotencyKey = idempotencyKeyHeader?.trim() || idempotencyKeyHeader2?.trim() || null;
    return this.supportService.addMessage({
      ticketId: id,
      body: dto.body,
      isInternal: dto.isInternal ?? false,
      idempotencyKey,
      principal,
    });
  }

  @Get('tickets/:id/messages')
  async listMessages(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    const principal = this.requireWorkforce(req);
    await this.requireFunction(req, 'customer.manage_support_case');
    await this.assertTicketInScope(id, principal);
    return this.supportService.listMessages(id, principal);
  }

  private async assertTicketInScope(
    ticketId: string,
    principal: AuthorizationPrincipal,
  ): Promise<void> {
    if (!this.institutionScope) return;
    const ticket = await this.supportService.getForInternal(ticketId);
    await this.institutionScope.assertCanAccessSupportTicketRecord(principal, {
      customerId: ticket.customerId,
      agentId: ticket.agentId,
    });
  }

  private requireWorkforce(req: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = req.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Authentication required');
    if (
      principal.type === 'CUSTOMER' ||
      principal.type === 'AGENT' ||
      (principal.type as string) === 'AGGREGATOR'
    ) {
      throw new ForbiddenException('Customer/Agent not allowed on workforce route');
    }
    if (!['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type)) {
      throw new ForbiddenException(`Principal type ${principal.type} not allowed`);
    }
    return principal;
  }

  private requireFunction(req: AuthenticatedRequest, functionCode: string): Promise<string> {
    return this.auth.requireFunction(req.authorizationPrincipal, functionCode, 'internal-support', [
      // SUPPORT is the primary principal of the support-queue surface (V1-OPS-01 §4/5/7/8/10
      // real SUPPORT sessions, V1-CUSTOMER-09 Part C, V1-HARDEN-01 Part C/G+E/G+D). The P1
      // hardening dropped SUPPORT from this allow-list, which — combined with the missing
      // `customer.manage_support_case` catalogue code on the SUPPORT identity — locked real
      // SUPPORT sessions out of their own queue entirely.
      'SUPPORT',
      'OPERATOR',
      'SERVICE',
      'PRIVILEGED',
    ]);
  }
}
