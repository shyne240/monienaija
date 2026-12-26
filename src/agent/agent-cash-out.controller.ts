import { Body, Controller, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common';

import { DataSource } from 'typeorm';

import { AgentCashOutService } from './agent-cash-out.service';
import { agentPaymentNumber } from './agent-payment-number';
import { RecoverCashOutDto } from './dto/recover-cash-out.dto';
import { CashOutReplacementStatusDto } from './dto/cash-out-replacement-status.dto';
import { CashOutDto } from './dto/cash-out.dto';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('agents')
export class AgentCashOutController {
  constructor(
    private readonly cashOutService: AgentCashOutService,
    private readonly db: DataSource,
  ) {}

  @Post('cash-out/replacement-status')
  @HttpCode(200)
  async replacementStatus(
    @Body() dto: CashOutReplacementStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId)
      throw new UnauthorizedException('Agent authentication required');
    return this.cashOutService.replacementStatus(
      principal,
      dto.idempotencyKey,
      dto.replacementOperationKey,
    );
  }

  @Post('cash-out/cancel-pending')
  @HttpCode(200)
  async cancelPending(@Body() dto: RecoverCashOutDto, @Req() req: AuthenticatedRequest) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId)
      throw new UnauthorizedException('Agent authentication required');
    return this.cashOutService.cancelPending(principal, dto.idempotencyKey);
  }

  @Post('cash-out/recover')
  @HttpCode(200)
  async recover(@Body() dto: RecoverCashOutDto, @Req() req: AuthenticatedRequest) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId)
      throw new UnauthorizedException('Agent authentication required');
    const receipt = await this.cashOutService.recoverReceipt(principal, dto.idempotencyKey);
    const journalId = 'journalId' in receipt ? receipt.journalId : null;
    return journalId
      ? { ...receipt, number: await agentPaymentNumber(this.db, journalId) }
      : receipt;
  }

  @Post('cash-out')
  @HttpCode(201)
  async cashOut(@Body() dto: CashOutDto, @Req() req: AuthenticatedRequest) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId) {
      throw new Error('Agent authentication required');
    }
    const result = await this.cashOutService.execute({
      agentId: principal.agentId,
      agentPrincipal: principal,
      agentPin: dto.agentPin,
      customerId: dto.customerId,
      customerPin: dto.customerPin,
      mfaChallengeId: dto.mfaChallengeId,
      otp: dto.otp,
      amountMinor: dto.amountMinor,
      currency: dto.currency,
      idempotencyKey: dto.idempotencyKey,
      reference: dto.reference,
      description: dto.description,
      correlationId: dto.correlationId,
      metadata: dto.metadata,
    });
    return { ...result, number: await agentPaymentNumber(this.db, result.journalId) };
  }
}
