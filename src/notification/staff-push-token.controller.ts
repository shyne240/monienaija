import { Body, Controller, Delete, Get, Post, Req, UnauthorizedException } from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { RegisterStaffPushTokenDto } from './dto/push-token.dto';
import { PushDeviceTokenService } from './push-device-token.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * ARENA 22 (expansion) — staff browser (Web Push) self-registration.
 *
 * Mounted under `/internal/notifications/me/push-tokens`. Nothing about this surface grants a
 * send capability: it lets an already-authenticated workforce principal declare where its OWN
 * browser notifications should be delivered.
 *
 * Who may register is a *receiving* decision, not a sending one, so it deliberately does NOT
 * require the (proposal-only) `notification.staff_send` function. It does require:
 *
 *   - a workforce-session principal type (OPERATOR / PRIVILEGED), and
 *   - a live session id, which the destination is bound to.
 *
 * `readOnlyPrincipal` is NOT excluded: a read-only auditor receiving an operational notification
 * is legitimate, and receiving cannot alter a record. That is the opposite of the send path,
 * where the existing customer-send surface refuses read-only principals.
 *
 * Scope is a constant (STAFF_WEB). The request body cannot name an owner or a scope.
 */
@Controller('internal/notifications/me/push-tokens')
export class StaffPushTokenController {
  constructor(private readonly pushTokens: PushDeviceTokenService) {}

  @Post()
  register(@Body() dto: RegisterStaffPushTokenDto, @Req() request: AuthenticatedRequest) {
    const principalId = this.requireStaffSelf(request);
    return this.pushTokens.registerForOwner(
      { kind: 'STAFF', staffPrincipalId: principalId },
      {
        installationId: dto.installationId,
        token: dto.token,
        appVersion: dto.appVersion ?? null,
        deviceModel: dto.deviceModel ?? null,
        locale: dto.locale ?? null,
        // Present only for a cross-owner handover; the FCM token alone no longer authorizes one.
        bindingSecret: dto.bindingSecret ?? null,
        // Recovery: the signed-in workforce principal explicitly replaces ITS OWN installation
        // verifier. Honoured for same-owner rows only.
        resetBinding: dto.resetBinding === true,
        // a2_workforce_sessions.id. The resolver re-checks this row (status ACTIVE, not revoked,
        // not expired, principal matches) on every send, so logout and expiry take effect without
        // the browser having to cooperate.
        sessionId: this.sessionIdOf(request),
      },
    );
  }

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    const principalId = this.requireStaffSelf(request);
    return this.pushTokens.listForOwner({ kind: 'STAFF', staffPrincipalId: principalId });
  }

  @Delete()
  revoke(@Body() dto: { installationId?: string }, @Req() request: AuthenticatedRequest) {
    const principalId = this.requireStaffSelf(request);
    return this.pushTokens.revokeForOwner(
      { kind: 'STAFF', staffPrincipalId: principalId },
      String(dto?.installationId ?? ''),
      'USER_LOGOUT',
    );
  }

  private requireStaffSelf(request: AuthenticatedRequest): string {
    const principal = request?.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Workforce authentication required');
    // The two workforce-session types. SUPPORT identities are issued by a separate surface with
    // their own session lifecycle and are not part of this audience.
    if (principal.type !== 'OPERATOR' && principal.type !== 'PRIVILEGED') {
      throw new UnauthorizedException('Workforce authentication required');
    }
    if (!principal.principalId)
      throw new UnauthorizedException('Workforce authentication required');
    return principal.principalId;
  }

  private sessionIdOf(request: AuthenticatedRequest): string {
    const sessionId = request.authorizationPrincipal?.sessionId;
    if (!sessionId) throw new UnauthorizedException('Workforce session required');
    return sessionId;
  }
}
