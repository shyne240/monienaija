import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { nameStaff } from './audit-people';

const MOST = 100;
const STAFF = ['SUPPORT', 'OPERATOR', 'PRIVILEGED'];

/**
 * Who a staff login key belongs to, so pages can say "Asked by ada@…" instead of showing the key.
 * Read-only, staff only, and it answers for staff keys alone: unknown and customer ids are left out.
 */
@Controller('internal/staff-names')
export class StaffNamesController {
  constructor(private readonly dataSource: DataSource) {}

  /** The same question for staff whose role may only read (an auditor cannot send a POST). */
  @Get()
  async read(
    @Req() req: { authorizationPrincipal?: AuthorizationPrincipal },
    @Query('ids') ids?: string,
  ): Promise<Record<string, string>> {
    return this.names(req, { ids: (ids ?? '').split(',').filter(Boolean) });
  }

  @Post()
  @HttpCode(200)
  async names(
    @Req() req: { authorizationPrincipal?: AuthorizationPrincipal },
    @Body() body: { ids?: unknown },
  ): Promise<Record<string, string>> {
    if (!STAFF.includes(req.authorizationPrincipal?.type ?? ''))
      throw new ForbiddenException('Staff sign-in required');
    const ids = body?.ids;
    if (
      !Array.isArray(ids) ||
      ids.length === 0 ||
      ids.length > MOST ||
      !ids.every((id) => typeof id === 'string' && id.length <= 300)
    )
      throw new BadRequestException(`ids must be a list of 1 to ${MOST} staff keys`);
    return Object.fromEntries(
      await nameStaff((sql, parameters) => this.dataSource.query(sql, parameters), ids as string[]),
    );
  }
}
