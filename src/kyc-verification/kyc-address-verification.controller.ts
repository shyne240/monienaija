import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { KycAddressVerificationService } from './kyc-address-verification.service';
import { KycTier3UpgradeService } from './kyc-tier3-upgrade.service';

interface WorkforceRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * Tier 3 address evidence and upgrade endpoints.
 *
 * Paths sit under the existing `internal/kyc/review-workspace` prefix so the established route
 * policy (workforce session, MFA, operator/privileged principal, institution scope enforced in the
 * services) applies unchanged. The catalogue function each handler needs is enforced by the service,
 * not by the path.
 */
@Controller('internal/kyc/review-workspace')
export class KycAddressVerificationController {
  constructor(
    private readonly address: KycAddressVerificationService,
    private readonly upgrades: KycTier3UpgradeService,
  ) {}

  @Get('address-verification/capabilities')
  @Header('Cache-Control', 'no-store')
  async capabilities(@Req() req: WorkforceRequest) {
    return {
      ...(await this.address.capabilities()),
      upgrade: this.upgrades.capabilities(req.authorizationPrincipal),
    };
  }

  @Post('customers/:customerId/address-verification')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verify(
    @Req() req: WorkforceRequest,
    @Param('customerId') customerId: string,
    @Body() body: { requestId?: string },
  ) {
    if (!body?.requestId) throw new BadRequestException('requestId is required');
    return this.address.submitVerification(req.authorizationPrincipal, customerId, body.requestId);
  }

  /**
   * The stored address evidence for one customer. Read-only and deliberately customer-scoped: it
   * answers "what is missing or expired here, and whose turn is it" for the reviewer's panel.
   */
  @Get('customers/:customerId/address-verification/evidence')
  @Header('Cache-Control', 'no-store')
  evidence(@Param('customerId') customerId: string) {
    return this.address.evidenceFor(customerId);
  }

  @Get('customers/:customerId/tier3-upgrades')
  @Header('Cache-Control', 'no-store')
  list(@Req() req: WorkforceRequest, @Param('customerId') customerId: string) {
    void req;
    return this.upgrades.list(customerId);
  }

  @Post('customers/:customerId/tier3-upgrades')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  request(
    @Req() req: WorkforceRequest,
    @Param('customerId') customerId: string,
    @Body() body: { note?: string },
  ) {
    return this.upgrades.request(req.authorizationPrincipal, customerId, body?.note ?? '');
  }

  @Post('tier3-upgrades/:requestId/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  approve(
    @Req() req: WorkforceRequest,
    @Param('requestId') requestId: string,
    @Body() body: { comment?: string },
  ) {
    return this.upgrades.approve(req.authorizationPrincipal, requestId, body?.comment);
  }
}
