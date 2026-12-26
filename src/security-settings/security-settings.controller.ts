import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { CommercialRuleGovernanceService } from '../authorization/commercial-rule-governance.service';
import { AuditService } from '../operations/audit.service';
import {
  forgetSecuritySettings,
  readSecuritySettings,
  type SecuritySettings,
} from './security-settings';

interface Request {
  authorizationPrincipal?: AuthorizationPrincipal;
}
type SettingsInput = Partial<SecuritySettings> & { reason?: unknown };

const FUNCTION = 'workforce.role.modify';
const ACTION = 'SECURITY_SETTINGS_CHANGE';

function whole(value: unknown, name: string, least: number, most: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < least || value > most)
    throw new BadRequestException(`${name} must be a whole number from ${least} to ${most}`);
  return value;
}

/**
 * Sign-out times and the first-day cap. The owner asks for a change, a finance controller approves
 * it: loosening sign-in safety must never be one person's decision.
 */
@Controller('internal/security-settings')
export class SecuritySettingsController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly auth: AuthorizationService,
    private readonly governance: CommercialRuleGovernanceService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async read(@Req() req: Request): Promise<SecuritySettings> {
    // Every signed-in staff member needs the staff time, so their own screen can count it down.
    if (!req.authorizationPrincipal || req.authorizationPrincipal.type === 'CUSTOMER')
      throw new ForbiddenException('Staff sign-in required');
    return readSecuritySettings(this.dataSource, { fresh: true });
  }

  @Patch()
  async request(@Req() req: Request, @Body() body: SettingsInput) {
    await this.allow(req);
    const payload = this.payload(body);
    return this.governance.requestChange({
      principal: req.authorizationPrincipal!,
      action: ACTION,
      payload,
      reason: payload.reason,
    });
  }

  @Post('changes/:approvalId/execute')
  @HttpCode(200)
  async execute(
    @Req() req: Request,
    @Param('approvalId') approvalId: string,
    @Body() body: SettingsInput,
  ) {
    await this.allow(req);
    const payload = this.payload(body);
    await this.governance.executeChange({
      principal: req.authorizationPrincipal!,
      action: ACTION,
      approvalId,
      payload,
      write: (_id, manager) =>
        this.write(manager, payload, req.authorizationPrincipal!.principalId, approvalId),
    });
    forgetSecuritySettings(this.dataSource);
    return readSecuritySettings(this.dataSource, { fresh: true });
  }

  private async write(
    manager: EntityManager,
    next: ReturnType<SecuritySettingsController['payload']>,
    actor: string,
    approvalId: string,
  ): Promise<void> {
    const before = await readSecuritySettings(manager, { fresh: true });
    const result = await manager.query<[unknown[], number]>(
      `UPDATE security_settings
          SET app_idle_minutes=$1, app_session_hours=$2, staff_idle_minutes=$3,
              first_day_cap_enabled=$4, first_day_cap_minor=$5, staff_code_by=$8,
              version=version+1, updated_by=$6, updated_at=now()
        WHERE id=1 AND version=$7`,
      [
        next.appIdleMinutes,
        next.appSessionHours,
        next.staffIdleMinutes,
        next.firstDayCapEnabled,
        next.firstDayCapMinor,
        actor,
        next.version,
        next.staffCodeBy,
      ],
    );
    if (result[1] !== 1)
      throw new ConflictException('These settings were changed by someone else. Ask again.');
    await this.audit.record(manager, {
      entityType: 'SECURITY_SETTINGS',
      entityId: approvalId,
      action: 'SECURITY_SETTINGS_CHANGED',
      actor,
      previousValues: { ...before },
      newValues: { ...next },
    });
  }

  private payload(body: SettingsInput) {
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 500)
      throw new BadRequestException('reason must contain 1 to 500 characters');
    if (typeof body.firstDayCapEnabled !== 'boolean')
      throw new BadRequestException('firstDayCapEnabled must be true or false');
    const cap = String(body.firstDayCapMinor ?? '');
    // CBN allows a lower cap, never a higher one.
    if (!/^\d{1,10}$/.test(cap) || BigInt(cap) < 1n || BigInt(cap) > 2_000_000n)
      throw new BadRequestException('The first-day amount must be between ₦0.01 and ₦20,000');
    const staffCodeBy = body.staffCodeBy;
    if (staffCodeBy !== 'EMAIL' && staffCodeBy !== 'SMS' && staffCodeBy !== 'BOTH')
      throw new BadRequestException('Choose email, SMS or both for the staff sign-in code');
    return {
      appIdleMinutes: whole(body.appIdleMinutes, 'appIdleMinutes', 1, 60),
      appSessionHours: whole(body.appSessionHours, 'appSessionHours', 1, 24),
      staffIdleMinutes: whole(body.staffIdleMinutes, 'staffIdleMinutes', 5, 60),
      firstDayCapEnabled: body.firstDayCapEnabled,
      firstDayCapMinor: BigInt(cap).toString(),
      staffCodeBy,
      version: whole(body.version, 'version', 1, 2_000_000_000),
      reason,
    };
  }

  private allow(req: Request): Promise<string> {
    return this.auth.requireFunction(req.authorizationPrincipal, FUNCTION, 'security_settings', [
      'OPERATOR',
      'PRIVILEGED',
    ]);
  }
}
