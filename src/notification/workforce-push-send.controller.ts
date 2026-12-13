import { Body, Controller, ForbiddenException, Param, Post, Req } from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { type SendCapabilityPolicy, WorkforcePushSendService } from './workforce-push-send.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * ARENA 22 (expansion) — workforce push sending, preview → confirm, for AGENT and STAFF.
 *
 * SHIPPED DISABLED. `SEND_CAPABILITIES` below carries `functionCode: null` for both audiences,
 * because `notification.agent_send` and `notification.staff_send` are proposals awaiting the
 * owner's approval. With a null code the service refuses every request with
 * `SEND_CAPABILITY_NOT_GRANTED`, for every role, including PRIVILEGED.
 *
 * Why the gate lives in the service and not in the route policy: naming a catalogue function that
 * no role holds would make the guard deny the request before the controller could explain why, and
 * would also imply the capability exists. The route is therefore registered as an ordinary
 * workforce-session route and the service is the single place that decides — one gate, one reason,
 * impossible to half-enable.
 *
 * Enabling either audience is a two-line change (set the function code, add it to the catalogue
 * seed and role mapping) and is deliberately NOT done here.
 */
const SEND_CAPABILITIES: Record<'AGENT' | 'STAFF', SendCapabilityPolicy> = {
  AGENT: {
    functionCode: null,
    // Platform-wide messaging is not granted by any existing capability.
    platformSendScope: null,
    // Recorded as the PROPOSED holders. Inert while functionCode is null, and not a grant.
    allowedRoles: ['OPERATOR', 'PRIVILEGED'],
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
  },
  STAFF: {
    functionCode: null,
    // Platform-wide messaging is not granted by any existing capability.
    platformSendScope: null,
    allowedRoles: ['PRIVILEGED'],
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
  },
};

@Controller('internal/notifications/workforce-push')
export class WorkforcePushSendController {
  constructor(private readonly sender: WorkforcePushSendService) {}

  @Post('agents/:agentId/previews')
  createAgentPreview(
    @Body() body: unknown,
    @Param('agentId') agentId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    this.assertAudienceEnabled('AGENT');
    return this.sender.createPreview(
      'AGENT',
      agentId,
      this.messageOf(body),
      this.principal(request),
    );
  }

  @Post('agents/previews/:previewId/confirm')
  confirmAgentPreview(@Param('previewId') previewId: string, @Req() request: AuthenticatedRequest) {
    this.assertAudienceEnabled('AGENT');
    return this.sender.confirmPreview('AGENT', previewId, this.principal(request));
  }

  @Post('staff/:principalId/previews')
  createStaffPreview(
    @Body() body: unknown,
    @Param('principalId') principalId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    this.assertAudienceEnabled('STAFF');
    return this.sender.createPreview(
      'STAFF',
      principalId,
      this.messageOf(body),
      this.principal(request),
    );
  }

  @Post('staff/previews/:previewId/confirm')
  confirmStaffPreview(@Param('previewId') previewId: string, @Req() request: AuthenticatedRequest) {
    this.assertAudienceEnabled('STAFF');
    return this.sender.confirmPreview('STAFF', previewId, this.principal(request));
  }

  /**
   * Defence in depth for the ungranted state. The service refuses as well; refusing here means a
   * request never reaches the database layer of a capability that is not approved.
   */
  private assertAudienceEnabled(audience: 'AGENT' | 'STAFF'): void {
    if (!SEND_CAPABILITIES[audience].functionCode) {
      throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    }
  }

  private principal(request: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = request.authorizationPrincipal;
    if (!principal) throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    return principal;
  }

  /** Only `message` is accepted; anything else is refused rather than ignored. */
  private messageOf(body: unknown): unknown {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    }
    return (body as Record<string, unknown>).message;
  }
}
