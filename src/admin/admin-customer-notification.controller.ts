import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { StaffCustomerNotificationService } from '../notification/staff-customer-notification.service';

interface AuthenticatedRequest {
  headers?: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

const CUSTOMER_SEND_FUNCTION = 'notification.customer_send';
const CUSTOMER_HISTORY_FUNCTION = 'notification.view_deliveries';
const ALLOWED_WORKFORCE_TYPES = ['OPERATOR', 'PRIVILEGED'] as const;

@Controller('internal/customers/:customerId/notifications')
export class AdminCustomerNotificationController {
  constructor(
    private readonly auth: AuthorizationService,
    private readonly institutionScope: InstitutionWorkforceScopeService,
    private readonly notifications: StaffCustomerNotificationService,
  ) {}

  @Get()
  async workspace(
    @Req() req: AuthenticatedRequest,
    @Param('customerId') customerId: string,
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const principal = await this.requireFunction(
      req,
      CUSTOMER_HISTORY_FUNCTION,
      'customer-notification-history',
    );
    await this.institutionScope.assertCanAccessCustomerRecord(principal, customerId);
    const page = this.parsePositiveInteger(pageRaw, 1, 'page');
    const limit = this.parsePositiveInteger(limitRaw, 10, 'limit');
    if (limit > 50) throw new BadRequestException('limit must be between 1 and 50.');
    return this.notifications.workspace(customerId, principal, page, limit);
  }

  @Post('previews')
  async createPreview(
    @Req() req: AuthenticatedRequest,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    const principal = await this.requireFunction(
      req,
      CUSTOMER_SEND_FUNCTION,
      'customer-notification-preview',
    );
    await this.institutionScope.assertCanAccessCustomerRecord(principal, customerId);
    const message = this.parseMessageBody(body);
    return this.notifications.createPreview(customerId, principal, message);
  }

  @Post('previews/:previewId/confirm')
  async confirmPreview(
    @Req() req: AuthenticatedRequest,
    @Param('customerId') customerId: string,
    @Param('previewId') previewId: string,
  ) {
    const principal = await this.requireFunction(
      req,
      CUSTOMER_SEND_FUNCTION,
      'customer-notification-send',
    );
    await this.institutionScope.assertCanAccessCustomerRecord(principal, customerId);
    if (principal.readOnlyPrincipal) throw new ForbiddenException('READ_ONLY_PRINCIPAL');
    return this.notifications.confirmPreview(customerId, previewId, principal);
  }

  private async requireFunction(
    req: AuthenticatedRequest,
    functionCode: string,
    resourceType: string,
  ): Promise<AuthorizationPrincipal> {
    const principal = req.authorizationPrincipal;
    await this.auth.requireFunction(principal, functionCode, resourceType, ALLOWED_WORKFORCE_TYPES);
    if (!principal) throw new ForbiddenException('Authentication required.');
    if (functionCode === CUSTOMER_SEND_FUNCTION && principal.readOnlyPrincipal) {
      throw new ForbiddenException('READ_ONLY_PRINCIPAL');
    }
    return principal;
  }

  private parseMessageBody(value: unknown): unknown {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Body must be a JSON object.');
    }
    const body = value as Record<string, unknown>;
    for (const key of Object.keys(body)) {
      if (key !== 'message') throw new BadRequestException(`Unknown field: ${key}`);
    }
    return body.message;
  }

  private parsePositiveInteger(value: string | undefined, fallback: number, name: string): number {
    if (value === undefined || value === '') return fallback;
    if (!/^[1-9]\d*$/.test(value)) {
      throw new BadRequestException(`${name} must be a positive integer.`);
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      throw new BadRequestException(`${name} must be a positive integer.`);
    }
    return parsed;
  }
}
