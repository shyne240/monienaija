import { Body, Controller, Delete, Get, Post, Req, UnauthorizedException } from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import {
  ClaimPendingRevocationDto,
  PushPendingRevocationReceiptDto,
  RegisterPushTokenDto,
  RevokePushTokenDto,
} from './dto/push-token.dto';
import { PushDeviceTokenService } from './push-device-token.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * ARENA 22 — authenticated push device-token surface for the customer Android app.
 *
 * Paths live under `/customers/me/*`, which the existing route-policy registry already binds to
 * CUSTOMER SELF (`authorization/route-policy-registry.ts`, the `customers/me` branch). No new
 * authorization concept is introduced, and every handler re-checks the principal as defence in
 * depth, exactly like `CustomerPreferenceController`.
 *
 * A token row is a delivery destination, never authority: registering one cannot move money,
 * mark a payment successful, or change a ledger entry. Nothing here returns the raw token.
 */
@Controller('customers/me/push-tokens')
export class PushTokenController {
  constructor(private readonly pushTokens: PushDeviceTokenService) {}

  /** Register or refresh (rotate) this installation's FCM token for the signed-in customer. */
  @Post()
  register(@Body() dto: RegisterPushTokenDto, @Req() request: AuthenticatedRequest) {
    const principal = this.requireCustomer(request);
    // The session comes from the validated principal, never from the body: a client cannot
    // register a destination under a session it does not hold.
    return this.pushTokens.register(principal.customerId!, {
      ...dto,
      sessionId: principal.sessionId!,
    });
  }

  /** The customer's own live registrations, masked. */
  @Get()
  list(@Req() request: AuthenticatedRequest) {
    const customerId = this.requireCustomerSelf(request);
    return this.pushTokens.listForCustomer(customerId);
  }

  /**
   * Logout / account-switch cleanup. Scoped by installation id, so a client that has already
   * discarded its FCM token can still retire the row it created.
   */
  @Delete()
  revoke(@Body() dto: RevokePushTokenDto, @Req() request: AuthenticatedRequest) {
    const customerId = this.requireCustomerSelf(request);
    return this.pushTokens.revoke(customerId, dto.installationId, dto.reason ?? 'USER_LOGOUT');
  }

  /**
   * Ask for a receipt to redeem after an offline logout. Called while the session is still valid;
   * the app keeps only the receipt, never the token, for cleanup.
   */
  @Post('pending-revocation')
  issuePendingRevocation(
    @Body() dto: PushPendingRevocationReceiptDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const principal = this.requireCustomer(request);
    return this.pushTokens.issuePendingRevocationReceipt(
      principal.customerId!,
      dto.installationId,
      dto.reason,
    );
  }

  /** Redeem a stored receipt once connectivity returns. */
  @Post('pending-revocation/claim')
  claimPendingRevocation(
    @Body() dto: ClaimPendingRevocationDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const principal = this.requireCustomer(request);
    return this.pushTokens.claimPendingRevocation(principal.customerId!, dto.receipt);
  }

  private requireCustomer(request: AuthenticatedRequest): AuthorizationPrincipal {
    const principal = request?.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Customer authentication required');
    if (
      principal.type !== 'CUSTOMER' ||
      principal.customerAccess !== 'SELF' ||
      !principal.sessionId ||
      !principal.customerId ||
      principal.principalId !== principal.customerId
    ) {
      throw new UnauthorizedException('Customer authentication required');
    }
    return principal;
  }

  private requireCustomerSelf(request: AuthenticatedRequest): string {
    return this.requireCustomer(request).customerId!;
  }
}
