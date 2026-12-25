import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../../authorization/authorization.types';
import { WalletStatementRenderService } from './wallet-statement-render.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LONGEST_DAYS = 366;

/** The customer's own statement: the same audited PDF staff can produce, for their own wallet only. */
@Controller('customers/me/statement')
export class CustomerStatementController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly statements: WalletStatementRenderService,
  ) {}

  @Get()
  async download(
    @Req() req: { authorizationPrincipal?: AuthorizationPrincipal },
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const principal = req.authorizationPrincipal;
    if (!principal || principal.type !== 'CUSTOMER' || !principal.customerId)
      throw new UnauthorizedException('Customer authentication required');
    if (!from || !to || !DAY.test(from) || !DAY.test(to))
      throw new BadRequestException('Choose a start date and an end date.');
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (!Number.isFinite(days) || days < 0)
      throw new BadRequestException('The end date must be on or after the start date.');
    if (days > LONGEST_DAYS) throw new BadRequestException('Choose a period of one year or less.');
    const wallets = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM wallet_accounts
        WHERE customer_id=$1::text AND owner_class='CUSTOMER' AND currency='NGN'
        ORDER BY created_at LIMIT 1`,
      [principal.customerId],
    );
    if (!wallets[0]) throw new NotFoundException('You do not have a wallet yet.');
    const statement = await this.statements.generate({
      customerId: principal.customerId,
      walletId: wallets[0].id,
      from,
      to,
      principal,
      owner: true,
    });
    return {
      fileName: statement.fileName,
      mimeType: 'application/pdf',
      transactions: statement.rowCount,
      pages: statement.pageCount,
      contentBase64: statement.pdf.toString('base64'),
    };
  }
}
