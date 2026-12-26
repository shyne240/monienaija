import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Patch,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { FastifyRequest } from 'fastify';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { A2SecurityRateLimitService } from '../authorization/security-rate-limit.service';
import { LocalAdminAuthenticationService } from './local-admin-authentication.service';

interface RequestWithContext extends FastifyRequest {
  requestContext?: { correlationId: string };
  authorizationPrincipal?: AuthorizationPrincipal;
}

export class AddStaffLoginDto {
  @IsString()
  @MaxLength(255)
  email!: string;
}

export class ChangeOwnLoginDto {
  @IsString()
  @MaxLength(200)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @ValidateIf((body: ChangeOwnLoginDto) => body.phone !== null && body.phone !== undefined)
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  newPassword?: string;
}
export class ChangeStaffLoginDto {
  @IsString()
  @MaxLength(255)
  principalId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @ValidateIf((body: ChangeStaffLoginDto) => body.phone !== null && body.phone !== undefined)
  @IsString()
  @MaxLength(20)
  phone?: string | null;
}

/**
 * V1-ADMIN-LOCAL-LOGIN-01 — LOCAL DEVELOPMENT ONLY real username/password front door for
 * the Admin Web login screen.
 *
 * `POST /internal/a2/workforce/local-admin-sessions` is deliberately registered next to the
 * real OIDC exchange (`POST /internal/a2/workforce/sessions`) and uses the identical
 * route-policy authentication mode (`WORKFORCE_ASSERTION`, see route-policy-registry.ts):
 * unauthenticated, but hard-dependent on `A2_WORKFORCE_ENABLED=true` at the guard layer.
 * `LocalAdminAuthenticationService.login` then independently refuses outside
 * NODE_ENV=development/test, regardless of the guard outcome — see that service's doc
 * comment for the full, deliberately redundant gate chain.
 *
 * This controller never issues a session itself: every successful call returns exactly the
 * `A2WorkforceSessionTokenV1` shape `A2WorkforceSessionService.establish` already produces
 * for the real OIDC path, with the same roles/scopes/session storage/audit trail.
 */
@Controller('internal/a2/workforce')
export class LocalAdminAuthenticationController {
  constructor(
    private readonly localAdminAuthentication: LocalAdminAuthenticationService,
    private readonly rateLimit: A2SecurityRateLimitService,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
  ) {}

  /**
   * Adds a staff login on a test copy. Open to whoever may give staff a role, because a login is
   * useless without one; giving the role still goes through its own route and approvals.
   */
  @Post('staff-logins')
  @Header('Cache-Control', 'no-store')
  async addStaffLogin(@Body() body: AddStaffLoginDto, @Req() request: RequestWithContext) {
    const principal = request.authorizationPrincipal;
    const actor = await this.auth.requireFunction(
      principal,
      principal?.scopes.includes('workforce.role.assign')
        ? 'workforce.role.assign'
        : 'workforce.role.assign_operational',
      'LOCAL_ADMIN_CREDENTIAL',
      ['OPERATOR', 'PRIVILEGED'],
    );
    await this.rateLimit.consume(
      this.localAdminAuthentication.rateLimitRule('finance-role-administration'),
      [actor, principal?.sessionId ?? 'none', 'STAFF_LOGIN_ADD'],
      request.requestContext?.correlationId ?? 'unknown',
    );
    return this.localAdminAuthentication.addStaffLogin(body, actor);
  }

  /** The signed-in person's own email and phone, and how their sign-in code is sent. */
  @Get('staff-logins/me')
  @Header('Cache-Control', 'no-store')
  async ownLogin(@Req() request: RequestWithContext) {
    return { login: await this.localAdminAuthentication.ownLogin(this.staff(request)) };
  }

  @Patch('staff-logins/me')
  @Header('Cache-Control', 'no-store')
  async changeOwnLogin(@Body() body: ChangeOwnLoginDto, @Req() request: RequestWithContext) {
    const actor = this.staff(request);
    await this.limit(request, actor, 'STAFF_LOGIN_CHANGE');
    return this.localAdminAuthentication.changeOwnLogin(actor, body);
  }

  /** Only for whoever may give out the highest roles: a new address is where sign-in codes go. */
  @Patch('staff-logins')
  @Header('Cache-Control', 'no-store')
  async changeStaffLogin(@Body() body: ChangeStaffLoginDto, @Req() request: RequestWithContext) {
    const actor = await this.auth.requireFunction(
      request.authorizationPrincipal,
      'workforce.role.assign',
      'LOCAL_ADMIN_CREDENTIAL',
      ['OPERATOR', 'PRIVILEGED'],
    );
    await this.limit(request, actor, 'STAFF_LOGIN_CHANGE');
    return this.localAdminAuthentication.changeStaffLogin(body.principalId, body, actor);
  }

  private staff(request: RequestWithContext): string {
    const principal = request.authorizationPrincipal;
    if (!principal || principal.type === 'CUSTOMER')
      throw new ForbiddenException('Staff sign-in required');
    return principal.principalId;
  }

  private limit(request: RequestWithContext, actor: string, action: string) {
    return this.rateLimit.consume(
      this.localAdminAuthentication.rateLimitRule('finance-role-administration'),
      [actor, request.authorizationPrincipal?.sessionId ?? 'none', action],
      request.requestContext?.correlationId ?? 'unknown',
    );
  }

  @Post('local-admin-sessions')
  async login(
    @Body()
    body: {
      email?: string;
      password?: string;
      newPassword?: string;
      codeId?: string;
      code?: string;
    },
    @Req() request: RequestWithContext,
  ) {
    if (!body?.email || !body?.password) {
      throw new UnauthorizedException('Invalid local administrator credentials');
    }
    await this.rateLimit.consume(
      this.localAdminAuthentication.rateLimitRule(),
      [request.ip, body.email.trim().toLowerCase()],
      request.requestContext?.correlationId ?? 'unknown',
    );
    return this.localAdminAuthentication.login(body.email, body.password, body.newPassword, {
      codeId: body.codeId,
      code: body.code,
    });
  }
}
