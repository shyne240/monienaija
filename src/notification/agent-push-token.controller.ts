import { Body, Controller, Delete, Get, Post, Req, UnauthorizedException } from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { RegisterAgentPushTokenDto } from './dto/push-token.dto';
import { PushDeviceTokenService } from './push-device-token.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * ARENA 22 (expansion) — Agent Android push self-registration.
 *
 * Mounted under `/agents/me/*`, which the route-policy registry already binds to AGENT SELF via
 * `agentAccess: 'SELF'` (the `/api/v1/agents/` branch deliberately does not extract an `:id` for
 * the `me` subtree). No new authorization concept is introduced: an agent registering its own
 * handset is self-service, exactly like reading its own receiving number.
 *
 * Two things are never taken from the request body:
 *
 *   owner  the agent id comes from the validated principal (principal.agentId).
 *   scope  a constant for this route (AGENT_ANDROID), never client-supplied.
 *
 * A token row is a delivery destination, never authority: registering one cannot move money, mark
 * a payment successful or change a ledger entry. The raw token is never echoed back.
 */
@Controller('agents/me/push-tokens')
export class AgentPushTokenController {
  constructor(private readonly pushTokens: PushDeviceTokenService) {}

  @Post()
  register(@Body() dto: RegisterAgentPushTokenDto, @Req() request: AuthenticatedRequest) {
    const agentId = this.requireAgentSelf(request);
    return this.pushTokens.registerForOwner(
      { kind: 'AGENT', agentId },
      {
        installationId: dto.installationId,
        token: dto.token,
        appVersion: dto.appVersion ?? null,
        deviceModel: dto.deviceModel ?? null,
        locale: dto.locale ?? null,
        // Present only for a cross-owner handover; the FCM token alone no longer authorizes one.
        bindingSecret: dto.bindingSecret ?? null,
        // Recovery: the signed-in agent explicitly replaces ITS OWN installation verifier because
        // the handset no longer holds the current secret. Honoured for same-owner rows only.
        resetBinding: dto.resetBinding === true,
        // The session that authorizes this registration is also the login the destination is
        // bound to. Agents do not rotate sessions, so this id IS the login: when it is revoked or
        // expires the destination stops resolving, without client cooperation.
        sessionId: this.sessionIdOf(request),
      },
    );
  }

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    const agentId = this.requireAgentSelf(request);
    return this.pushTokens.listForOwner({ kind: 'AGENT', agentId });
  }

  /** Logout cleanup. Scoped to the authenticated agent, so an installation id alone is not enough. */
  @Delete()
  revoke(@Body() dto: { installationId?: string }, @Req() request: AuthenticatedRequest) {
    const agentId = this.requireAgentSelf(request);
    return this.pushTokens.revokeForOwner(
      { kind: 'AGENT', agentId },
      String(dto?.installationId ?? ''),
      'USER_LOGOUT',
    );
  }

  private requireAgentSelf(request: AuthenticatedRequest): string {
    const principal = request?.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Agent authentication required');
    if (
      principal.type !== 'AGENT' ||
      principal.agentAccess !== 'SELF' ||
      !principal.agentId ||
      principal.principalId !== principal.agentId
    ) {
      throw new UnauthorizedException('Agent authentication required');
    }
    return principal.agentId;
  }

  /**
   * A destination must be bound to the session that authorized its registration: without a
   * session id the row could never be invalidated by logout or expiry.
   */
  private sessionIdOf(request: AuthenticatedRequest): string {
    const sessionId = request.authorizationPrincipal?.sessionId;
    if (!sessionId) throw new UnauthorizedException('Agent session required');
    return sessionId;
  }
}
