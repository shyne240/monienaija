import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { WALLET_TO_BANK } from '../product-catalog/banking-product-identities';
import { WalletToBankPricingService } from './wallet-to-bank-pricing.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * Server-authoritative pricing preview for wallet→bank transfers.
 *
 * The preview is not an authorization; it is the exact fee the commitment would bind,
 * computed by the same service the commitment uses. The commitment re-prices inside its own
 * SERIALIZABLE transaction and refuses if the client sent a total that has since changed. Showing the preview prevents the customer from authorizing
 * a total they have not seen, but it never replaces the commitment's own binding.
 *
 * When no approved fee rule exists the preview reports zero fee — the same behaviour the
 * commitment's fee binding has (it returns null and the commitment proceeds without a fee).
 * No tariff is invented.
 */
@Controller()
export class BankingTransferPricingController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly pricing: WalletToBankPricingService,
  ) {}

  @Get('customers/me/banking/bank-transfer-preview')
  async customerPreview(
    @Req() req: AuthenticatedRequest,
    @Query('beneficiaryId') beneficiaryId?: string,
    @Query('amountMinor') amountMinor?: string,
    @Query('walletId') walletId?: string,
  ) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'CUSTOMER' || !principal.customerId)
      throw new UnauthorizedException('Customer authentication required');
    return this.preview(principal.customerId, 'CUSTOMER', beneficiaryId, amountMinor, walletId);
  }

  @Get('agents/me/banking/bank-transfer-preview')
  async agentPreview(
    @Req() req: AuthenticatedRequest,
    @Query('beneficiaryId') beneficiaryId?: string,
    @Query('amountMinor') amountMinor?: string,
    @Query('walletId') walletId?: string,
  ) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'AGENT' || !principal.agentId)
      throw new UnauthorizedException('Agent authentication required');
    return this.preview(principal.agentId, 'AGENT', beneficiaryId, amountMinor, walletId);
  }

  private async preview(
    ownerId: string,
    ownerType: 'CUSTOMER' | 'AGENT',
    beneficiaryId: string | undefined,
    amountMinor: string | undefined,
    walletId: string | undefined,
  ) {
    if (
      !beneficiaryId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(beneficiaryId)
    )
      throw new BadRequestException('beneficiaryId must be a UUID');
    if (!amountMinor || !/^[1-9]\d{0,18}$/.test(amountMinor))
      throw new BadRequestException('amountMinor must be a positive integer');
    const currency = 'NGN';

    // Verify caller owns the beneficiary and it is ACTIVE, verified BANK_ACCOUNT
    const ownerColumn = ownerType === 'CUSTOMER' ? 'customer_id' : 'agent_id';
    const benRows: Array<{
      destination_institution: string;
      destination_identifier: string;
      status: string;
      verified: boolean;
      beneficiary_type: string;
    }> = await this.dataSource.query(
      `SELECT destination_institution,destination_identifier,status,verified,beneficiary_type FROM customer_beneficiaries WHERE id=$1 AND ${ownerColumn}=$2 AND deleted_at IS NULL LIMIT 1`,
      [beneficiaryId, ownerId],
    );
    if (benRows.length === 0) throw new BadRequestException('Beneficiary not found');
    const ben = benRows[0]!;
    if (ben.status !== 'ACTIVE' || !ben.verified || ben.beneficiary_type !== 'BANK_ACCOUNT')
      throw new BadRequestException('Beneficiary is not an active verified bank account');

    // Verify wallet ownership if supplied
    if (walletId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(walletId))
        throw new BadRequestException('walletId must be a UUID');
      const wRows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT id FROM wallet_accounts WHERE id=$1 AND customer_id=$2::text AND owner_class=$3 AND status='ACTIVE' LIMIT 1`,
        [walletId.toLowerCase(), ownerId, ownerType],
      );
      if (wRows.length === 0) throw new BadRequestException('Wallet not found');
    }

    const productCode = WALLET_TO_BANK.productCode;
    const owner = { kind: ownerType, id: ownerId } as const;
    const wallets = await this.dataSource.query<Array<{ institution_id: string | null }>>(
      `SELECT institution_id FROM wallet_accounts WHERE customer_id=$1::text AND owner_class=$2
       AND status='ACTIVE' AND currency=$3 AND ($4::uuid IS NULL OR id=$4::uuid) LIMIT 1`,
      [ownerId, ownerType, currency, walletId ? walletId.toLowerCase() : null],
    );
    // The same service prices the transfer itself, so what is shown here is what is charged.
    const price = await this.pricing.price(this.dataSource.manager, {
      amountMinor,
      currency,
      productCode,
      payer: owner,
      institutionId: wallets[0]?.institution_id ?? null,
    });
    if (!price) {
      return {
        principalMinor: amountMinor,
        currency,
        feeMinor: '0',
        vatMinor: '0',
        totalDebitMinor: amountMinor,
        pricingSource: 'NO_FEE_RULE' as const,
        beneficiaryId,
        bankCode: ben.destination_institution,
      };
    }
    return {
      principalMinor: amountMinor,
      currency,
      feeMinor: price.feeMinor,
      vatMinor: price.vatMinor,
      totalDebitMinor: price.totalDebitMinor,
      pricingSource: 'APPROVED_RULE' as const,
      feeRuleId: price.ruleId,
      productCode,
      beneficiaryId,
      bankCode: ben.destination_institution,
    };
  }
}
