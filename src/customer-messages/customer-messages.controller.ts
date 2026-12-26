import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { CustomerMessagesService } from './customer-messages.service';

interface Request {
  authorizationPrincipal?: AuthorizationPrincipal;
}
type Input = Record<string, unknown>;

export const WRITE_MESSAGES = 'notification.message_customers';
export const APPROVE_MESSAGES = 'notification.approve_messages';
const TYPES = ['SUPPORT', 'OPERATOR', 'PRIVILEGED'] as const;

/** Messages staff write to customers. They show on the app's Notifications page. */
@Controller('internal/customer-messages')
export class CustomerMessagesController {
  constructor(
    private readonly auth: AuthorizationService,
    private readonly scope: InstitutionWorkforceScopeService,
    private readonly messages: CustomerMessagesService,
  ) {}

  @Get()
  async list(@Req() req: Request, @Query('status') status?: string, @Query('page') page?: string) {
    await this.canSee(req);
    return this.messages.list(status, page);
  }

  @Get('choices')
  async choices(@Req() req: Request) {
    await this.canSee(req);
    return this.messages.choices();
  }

  @Get('templates')
  async templates(@Req() req: Request) {
    await this.canSee(req);
    return this.messages.templates();
  }

  @Get('wordings')
  async wordings(@Req() req: Request) {
    await this.canSee(req);
    return this.messages.wordings();
  }

  @Post()
  async write(@Req() req: Request, @Body() body: Input) {
    const principal = await this.change(req, WRITE_MESSAGES);
    if (body?.audience === 'CUSTOMER') {
      const customer = typeof body.audienceValue === 'string' ? body.audienceValue.trim() : '';
      await this.scope.assertCanAccessCustomerRecord(principal, customer);
    } else await this.everyCustomer(principal);
    return this.messages.write(principal.principalId, {
      title: body?.title,
      body: body?.body,
      audience: body?.audience,
      audienceValue: body?.audienceValue,
      sendAt: body?.sendAt,
      endsAt: body?.endsAt,
    });
  }

  @Post('wordings')
  async writeWording(@Req() req: Request, @Body() body: Input) {
    const principal = await this.change(req, WRITE_MESSAGES);
    await this.everyCustomer(principal);
    return this.messages.writeWording(principal.principalId, {
      eventKey: body?.eventKey,
      title: body?.title,
      body: body?.body,
    });
  }

  @Post('templates')
  async addTemplate(@Req() req: Request, @Body() body: Input) {
    const principal = await this.change(req, WRITE_MESSAGES);
    return this.messages.saveTemplate(principal.principalId, {
      name: body?.name,
      title: body?.title,
      body: body?.body,
    });
  }

  @Put('templates/:id')
  async changeTemplate(@Req() req: Request, @Param('id') id: string, @Body() body: Input) {
    const principal = await this.change(req, WRITE_MESSAGES);
    return this.messages.saveTemplate(
      principal.principalId,
      { name: body?.name, title: body?.title, body: body?.body },
      id,
    );
  }

  @Delete('templates/:id')
  async removeTemplate(@Req() req: Request, @Param('id') id: string) {
    const principal = await this.change(req, WRITE_MESSAGES);
    return this.messages.removeTemplate(principal.principalId, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(@Req() req: Request, @Param('id') id: string) {
    const principal = await this.change(req, APPROVE_MESSAGES);
    await this.everyCustomer(principal);
    return this.messages.approve(principal.principalId, id);
  }

  @Post(':id/refuse')
  @HttpCode(200)
  async refuse(@Req() req: Request, @Param('id') id: string, @Body() body: Input) {
    const principal = await this.change(req, APPROVE_MESSAGES);
    await this.everyCustomer(principal);
    return this.messages.refuse(principal.principalId, id, body?.reason);
  }

  /** Either side may take a message away: a wrong message must be stoppable at once. */
  @Post(':id/stop')
  @HttpCode(200)
  async stop(@Req() req: Request, @Param('id') id: string) {
    const scopes = req.authorizationPrincipal?.scopes ?? [];
    const principal = await this.change(
      req,
      scopes.includes(APPROVE_MESSAGES) ? APPROVE_MESSAGES : WRITE_MESSAGES,
    );
    await this.everyCustomer(principal);
    return this.messages.stop(principal.principalId, id);
  }

  private async canSee(req: Request): Promise<void> {
    const scopes = req.authorizationPrincipal?.scopes ?? [];
    const held = [WRITE_MESSAGES, APPROVE_MESSAGES].find((code) => scopes.includes(code));
    await this.auth.requireFunction(
      req.authorizationPrincipal,
      held ?? WRITE_MESSAGES,
      'customer-messages',
      TYPES,
    );
    await this.everyCustomer(req.authorizationPrincipal!);
  }

  private async change(req: Request, code: string): Promise<AuthorizationPrincipal> {
    const principal = req.authorizationPrincipal;
    await this.auth.requireFunction(principal, code, 'customer-messages', TYPES);
    if (!principal || principal.readOnlyPrincipal)
      throw new ForbiddenException('Your login can only look here.');
    return principal;
  }

  /** Staff who work for one institution must not see or send messages meant for every customer. */
  private async everyCustomer(principal: AuthorizationPrincipal): Promise<void> {
    const scope = await this.scope.resolveCustomerRecordScope(principal);
    if (scope.mode === 'ASSIGNED_INSTITUTIONS')
      throw new ForbiddenException(
        'You work for one institution, so you cannot message every MonieNaija customer.',
      );
  }
}
