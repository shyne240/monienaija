import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { ScheduledTransferService } from './scheduled-transfer.service';

interface SelfRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

function customer(req: SelfRequest): AuthorizationPrincipal {
  const principal = req.authorizationPrincipal;
  if (!principal || principal.type !== 'CUSTOMER' || !principal.customerId)
    throw new UnauthorizedException('Customer authentication required');
  return principal;
}

@Controller('customers/me/scheduled-transfers')
export class ScheduledTransferController {
  constructor(private readonly schedules: ScheduledTransferService) {}

  @Get()
  async list(@Req() req: SelfRequest) {
    return { items: await this.schedules.list(customer(req).customerId!) };
  }

  @Post()
  @HttpCode(201)
  create(
    @Req() req: SelfRequest,
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') key?: string,
  ) {
    if (!key?.trim() || key.trim().length > 255)
      throw new BadRequestException('Idempotency-Key header is required');
    return this.schedules.create(customer(req), {
      recipientNumber: body?.recipientNumber,
      amountMinor: body?.amountMinor,
      note: body?.note,
      frequency: body?.frequency,
      startsOn: body?.startsOn,
      pin: body?.pin,
      requestKey: key.trim(),
    });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Req() req: SelfRequest, @Param('id') id: string) {
    return this.schedules.cancel(customer(req).customerId!, id);
  }
}
