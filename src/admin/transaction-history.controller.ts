import { plainReference } from '../payment/plain-reference';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DataSource } from 'typeorm';
import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { completePhone, ownsPhoneSql } from '../customer-registration/phone-search';
import { getRequestContext } from '../production/request-context';
import {
  TransactionHistoryExportService,
  type HistoryListPage,
  type TransactionHistoryExportQuery,
} from './transaction-history-export.service';

export const HISTORY_TYPES = [
  'WALLET_TRANSFER',
  'CASH_IN',
  'CASH_OUT',
  'CASH_TO_CASH',
  'WALLET_TO_BANK',
  'BANK_TO_WALLET',
  'CUSTOMER_FUNDING',
  'AGENT_FUNDING',
  'AGENT_DEFUNDING',
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function lagosBoundary(value: string): string {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException('Dates must be valid YYYY-MM-DD');
  return new Date(`${value}T00:00:00+01:00`).toISOString();
}

// One source row per business operation. Never join journal lines into the history.
function historySql(includeInvestigation: boolean) {
  return `WITH history AS (
 SELECT t.id, 'WALLET_TRANSFER'::text AS type, t.status::text, COALESCE(t.payment_reference,t.reference,t.id::text) AS reference,
 t.created_at, t.completed_at, t.amount_minor::text, t.fee_minor::text, t.vat_minor::text, t.currency,
 posted.institution_id AS institution_id, ARRAY[t.journal_id]::uuid[] AS journals,
 ${includeInvestigation ? `jsonb_build_object('sourceWalletId',t.source_wallet_id,'destinationWalletId',t.destination_wallet_id,'failureCode',t.failure_code,'failureMessage',t.failure_message)` : 'NULL::jsonb'} AS investigation
 FROM transfers t JOIN wallet_accounts w ON w.id=t.source_wallet_id LEFT JOIN ledger_journals posted ON posted.id=t.journal_id
 UNION ALL
 SELECT t.id, 'CASH_TO_CASH', t.status, COALESCE((SELECT l.transfer_number FROM cash_to_cash_locators l WHERE l.transfer_id=t.id LIMIT 1),t.reference,t.id::text), t.created_at,
 COALESCE(t.claimed_at,t.expired_at),t.principal_minor::text,t.fee_minor::text,t.vat_minor::text,t.currency,
 j.institution_id, ARRAY[t.journal_id,t.claim_journal_id]::uuid[],
 ${
   includeInvestigation
     ? `jsonb_build_object('agentId',t.agent_id,'beneficiaryPhoneMasked','••••••' || right(t.beneficiary_phone,4),
 'claimantCustomerId',t.claimant_customer_id,'claimReference',t.claim_reference,'claimedAt',t.claimed_at,
 'expiresAt',t.expires_at,'expiredAt',t.expired_at,'updatedAt',t.updated_at,'totalMinor',t.total_minor::text,
 'redemptionMethod',(SELECT e.new_values->>'redemptionMethod' FROM audit_events e WHERE e.entity_type='AGENT_CASH_TO_CASH_CLAIM' AND e.action='CASH_TO_CASH_CLAIMED' AND e.entity_id=t.claim_journal_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1))`
     : 'NULL::jsonb'
 }
 FROM cash_to_cash_transfers t JOIN ledger_journals j ON j.id=t.journal_id
 UNION ALL
 SELECT j.id,j.metadata->>'canonicalService',j.status::text,COALESCE(n.number,j.reference,j.id::text),j.created_at,j.posted_at,
 j.metadata->>'amountMinor','0','0',j.currency,j.institution_id,ARRAY[j.id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('agentId',j.metadata->>'agentId','customerId',COALESCE(j.metadata->>'customerId',j.metadata->>'recipientCustomerId'))` : 'NULL::jsonb'}
 FROM ledger_journals j LEFT JOIN agent_payment_numbers n ON n.journal_id=j.id WHERE j.metadata->>'canonicalService' IN ('CASH_IN','CASH_OUT') AND j.reversal_of_journal_id IS NULL
 UNION ALL
 SELECT fc.id,'WALLET_TO_BANK',fc.state,COALESCE(wd.payment_reference,bo.operation_reference,fc.id::text),fc.created_at,fc.resolved_at,
 COALESCE(fb.beneficiary_amount_minor,fa.amount_minor)::text,fb.service_fee_minor::text,fb.tax_minor::text,fa.currency,
 j.institution_id,ARRAY[fc.reservation_journal_id,fc.resolution_journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('principalType',fa.principal_type,'partyId',fa.principal_id,'walletId',fa.wallet_account_id,'operationReference',bo.operation_reference,'providerReference',bo.provider_transaction_reference,'providerState',bo.state,'externalOperationId',fc.external_operation_id,'totalDebitMinor',fb.customer_debit_minor::text)` : 'NULL::jsonb'}
 FROM financial_commitments fc JOIN financial_authorizations fa ON fa.id=fc.authorization_id
 JOIN ledger_journals j ON j.id=fc.reservation_journal_id
 LEFT JOIN LATERAL (SELECT b.* FROM banking_outbound_operations b WHERE b.external_operation_id=fc.external_operation_id ORDER BY b.created_at,b.id LIMIT 1) bo ON true
 LEFT JOIN external_operations weo ON weo.id=fc.external_operation_id
 LEFT JOIN withdrawals wd ON wd.id=weo.resource_id
 LEFT JOIN banking_operation_fee_bindings fb ON fb.external_operation_id=fc.external_operation_id
 UNION ALL
 SELECT r.id,'BANK_TO_WALLET',r.status,COALESCE(o.provider_reference,r.id::text),r.created_at,j.posted_at,
 r.amount_minor::text,'0','0',r.currency,j.institution_id,ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('walletId',r.wallet_account_id,'provider',r.provider_key,'providerObservedAt',r.provider_observed_at,'identitySource','LEGACY_RECEIPT_WITHOUT_ENVIRONMENT')` : 'NULL::jsonb'}
 FROM inbound_funding_receipts r JOIN ledger_journals j ON j.id=r.journal_id
 LEFT JOIN LATERAL (SELECT x.provider_reference FROM inbound_funding_observations x WHERE x.provider_key=r.provider_key AND x.provider_reference_hash=r.provider_reference_hash AND x.evidence_hash=r.evidence_hash ORDER BY x.created_at,x.id LIMIT 1) o ON true
 WHERE r.status='CREDITED'
 UNION ALL
 SELECT b.id,'BANK_TO_WALLET',CASE WHEN r.id IS NOT NULL THEN 'CREDITED' ELSE b.verification_state END,COALESCE(b.business_reference,b.provider_transaction_reference,b.id::text),b.recorded_at,j.posted_at,
 b.credited_amount_minor::text,b.provider_fee_minor::text,'0',b.currency,b.institution_id,ARRAY[COALESCE(r.journal_id,b.ledger_transaction_id)]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('provider',b.provider_key,'providerPaymentReference',b.provider_payment_reference,'grossAmountMinor',b.gross_amount_minor::text,'paidAt',b.paid_at,'postingState',CASE WHEN r.id IS NOT NULL THEN 'FLOAT_CREDITED' WHEN b.ledger_transaction_id IS NULL THEN 'NOT_POSTED' ELSE 'POSTED' END,'floatReceiptId',r.id,'walletId',r.wallet_account_id,'identitySource','BANK_INTAKE')` : 'NULL::jsonb'}
 FROM banking_inbound_payments b
 LEFT JOIN banking_inbound_float_links identity ON identity.payment_id=b.id
 LEFT JOIN agent_float_funding_receipts r ON r.id=identity.float_receipt_id
 LEFT JOIN ledger_journals j ON j.id=r.journal_id
 -- A direct Monnify-funded credit is not a float credit. It keeps its own canonical row below.
 WHERE b.resolution_state IS DISTINCT FROM 'CREDITED' OR b.credit_journal_id IS NULL
 UNION ALL
 SELECT b.id,'BANK_TO_WALLET','CREDITED',COALESCE(b.business_reference,b.provider_transaction_reference,b.id::text),b.recorded_at,cj.posted_at,
 COALESCE(bc.amount_minor,b.customer_credit_minor,b.credited_amount_minor)::text,b.provider_fee_minor::text,'0',b.currency,cj.institution_id,ARRAY[b.credit_journal_id]::uuid[],
 ${
   includeInvestigation
     ? `jsonb_build_object('provider',b.provider_key,'providerPaymentReference',b.provider_payment_reference,
 'businessReference',b.business_reference,'walletId',bc.wallet_id,'providerObservedAt',b.processed_at,
 'postingState','DIRECT_CREDIT_JOURNAL','floatReceiptId',NULL::uuid,'identitySource','BANK_INTAKE',
 'settlementAmountMinor',b.settlement_amount_minor::text,'monienaijaFeeMinor',b.monienaija_fee_minor::text)`
     : 'NULL::jsonb'
 }
 FROM banking_inbound_payments b
 JOIN ledger_journals cj ON cj.id=b.credit_journal_id
 LEFT JOIN bank_to_wallet_credits bc ON bc.inbound_payment_id=b.id
 WHERE b.resolution_state='CREDITED' AND b.credit_journal_id IS NOT NULL
 UNION ALL
 SELECT r.id,'AGENT_FUNDING','CREDITED',r.provider_transaction_reference,r.credited_at,j.posted_at,r.amount_minor::text,'0','0',r.currency,r.institution_id,ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('agentId',r.agent_id,'walletId',r.wallet_account_id,'provider',r.provider_key,'policyId',r.policy_id,'providerObservedAt',r.provider_observed_at,'fundingSource','INSTITUTION_BANK_RECEIPT')` : 'NULL::jsonb'}
 FROM agent_float_funding_receipts r JOIN ledger_journals j ON j.id=r.journal_id
 WHERE NOT EXISTS (SELECT 1 FROM banking_inbound_float_links identity WHERE identity.float_receipt_id=r.id)
 UNION ALL
 SELECT r.id,'CUSTOMER_FUNDING',r.status::text,COALESCE(r.short_reference,r.reference),r.created_at,COALESCE(r.approved_at,r.rejected_at),r.amount_minor::text,NULL::text,NULL::text,r.currency,COALESCE(scope.institution_id,j.institution_id),ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('customerId',r.customer_id,'channel',r.channel,'externalReference',r.external_reference,'makerId',r.maker_id,'checkerId',r.checker_id,'rejectionReason',r.rejection_reason,'scopeEvidenceId',scope.attribution_id,'scopeCapturedAt',scope.captured_at)` : 'NULL::jsonb'}
 FROM customer_funding_requests r LEFT JOIN ledger_journals j ON j.id=r.journal_id
 LEFT JOIN customer_funding_scope_evidence scope ON scope.request_id=r.id
 UNION ALL
 SELECT r.id,CASE r.direction WHEN 'FUND' THEN 'AGENT_FUNDING' ELSE 'AGENT_DEFUNDING' END,r.status,COALESCE(n.number,r.reference),r.created_at,COALESCE(r.executed_at,r.rejected_at),r.amount_minor::text,NULL::text,NULL::text,r.currency,j.institution_id,ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('agentId',r.agent_id,'approvalId',r.approval_id,'makerId',r.maker_principal_id,'checkerId',r.checker_principal_id,'rejectionReason',r.rejection_reason)` : 'NULL::jsonb'}
 FROM agent_funding_requests r LEFT JOIN ledger_journals j ON j.id=r.journal_id
 LEFT JOIN agent_payment_numbers n ON n.journal_id=r.journal_id
), scoped AS (SELECT * FROM history h WHERE ($1::boolean OR EXISTS (
 SELECT 1 FROM workforce_institution_assignments a WHERE a.principal_id=$2 AND a.status='ACTIVE' AND a.institution_id=h.institution_id
)))`;
}
// List reads do not need detail-only JSON or cash-to-cash audit subqueries.
// Keep source joins, historical scope, fees and business identities exactly shared.
export const HISTORY_SQL = historySql(true);
export const HISTORY_LIST_SQL = historySql(false);

interface Party {
  name: string;
  detail: string | null;
}
interface PartyPair {
  from: Party | null;
  to: Party | null;
}
interface PartyRow {
  row_id: string;
  side: 'from' | 'to';
  name: string | null;
  detail: string | null;
}

type Request = { authorizationPrincipal?: AuthorizationPrincipal };
@Controller('internal/admin/transaction-history')
export class TransactionHistoryController {
  constructor(
    private readonly db: DataSource,
    private readonly auth: AuthorizationService,
    private readonly exporter: TransactionHistoryExportService,
  ) {}
  private async scope(req: Request) {
    await this.auth.requireFunction(
      req.authorizationPrincipal,
      'transaction.view',
      'transaction-history',
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    );
    return [
      Boolean(req.authorizationPrincipal?.scopes.includes('institution.attribution.view')),
      req.authorizationPrincipal!.principalId,
    ];
  }
  @Get()
  list(@Req() req: Request, @Query() q: Record<string, string>) {
    return this.page(req, q);
  }

  /**
   * CSV export of every record matching the filters the page applies.
   *
   * Deliberately a sibling of `list()` on the same route prefix: the route policy that guards the
   * list guards this too (workforce session, `transaction.view`, `transaction-history` resource),
   * so export cannot be reached by any principal that cannot already read the list. The export
   * drains `list()` page by page, so the filters, Lagos day boundaries, institution scope and
   * masking are literally the same code path.
   *
   * `limit` and `cursor` are rejected rather than ignored: they are paging controls the export
   * drives itself, and accepting them would let a caller ask for a partial file that looks whole.
   */
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async exportCsv(
    @Req() req: Request,
    @Query() q: Record<string, string>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    // Authorization, principal type and institution scope are established by the page read itself.
    await this.scope(req);
    if (Object.values(q).some((value) => typeof value !== 'string')) {
      throw new BadRequestException('Query parameters must be single strings');
    }
    for (const paging of ['limit', 'cursor'] as const) {
      if (q[paging] !== undefined) {
        throw new BadRequestException(
          `Export applies its own paging; remove the ${paging} parameter`,
        );
      }
    }
    const filters: TransactionHistoryExportQuery = {
      type: q.type,
      status: q.status,
      reference: q.reference,
      customer: q.customer,
      direction: q.direction,
      minAmount: q.minAmount,
      maxAmount: q.maxAmount,
      account: q.account,
      from: q.from,
      to: q.to,
    };
    const reader = {
      list: (request: Request, query: Record<string, string>) => this.page(request, query),
    };
    const result = await this.exporter.export(reader, req, filters);
    const context = getRequestContext(req as unknown as FastifyRequest);
    reply
      .header('X-Export-Id', result.exportId)
      .header('X-Export-Rows', String(result.rowCount))
      .header('X-Request-Id', context.requestId)
      .header(
        'Content-Disposition',
        `attachment; filename="${result.fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
      )
      .header('X-Content-Type-Options', 'nosniff')
      .send(result.body);
  }

  /** The single read implementation behind both the screen and the export. */
  private async page(req: Request, q: Record<string, string>): Promise<HistoryListPage> {
    const values: unknown[] = await this.scope(req);
    if (Object.values(q).some((value) => typeof value !== 'string')) {
      throw new BadRequestException('Query parameters must be single strings');
    }
    const conditions: string[] = [];
    const add = (sql: string, value: unknown) => {
      values.push(value);
      conditions.push(sql.replace('?', `$${values.length}`));
    };
    if (q.type) {
      if (!HISTORY_TYPES.includes(q.type))
        throw new BadRequestException('Unsupported transaction type');
      add('type = ?', q.type);
    }
    if (q.status) {
      if (!/^[A-Z_]{2,40}$/.test(q.status)) throw new BadRequestException('Invalid status');
      add('status = ?', q.status);
    }
    if (q.reference) {
      if (q.reference.length > 255) throw new BadRequestException('Reference too long');
      // Staff may paste the customer's reference or the bank operation reference.
      // Numbers are matched with or without the MN that earlier receipts carry.
      const typed = q.reference.trim();
      const digits = /^(?:MN)?(\d{1,18})$/i.exec(typed)?.[1];
      values.push(
        digits ? [typed, digits, `MN${digits}`, `MN${digits.padStart(12, '0')}`] : [typed],
      );
      conditions.push(
        `(reference = ANY($${values.length}::text[]) OR (type='WALLET_TO_BANK' AND id IN (SELECT c.id FROM financial_commitments c JOIN banking_outbound_operations b ON b.external_operation_id=c.external_operation_id WHERE b.operation_reference = ANY($${values.length}::text[]))))`,
      );
    }
    if (q.customer?.trim()) {
      if (!req.authorizationPrincipal!.scopes.includes('customer.view'))
        throw new ForbiddenException('Customer search is not available to this role');
      const owners = await this.findParties(q.customer.trim());
      values.push(owners);
      const owned = `$${values.length}::text[]`;
      const direction = q.direction?.trim().toUpperCase();
      if (direction && !['IN', 'OUT'].includes(direction))
        throw new BadRequestException('direction must be IN or OUT');
      // A wallet is a liability, so a debit is money leaving the customer.
      const line = direction ? `AND l.direction='${direction === 'OUT' ? 'DEBIT' : 'CREDIT'}'` : '';
      const ends =
        direction === 'OUT'
          ? '(t.source_wallet_id)'
          : direction === 'IN'
            ? '(t.destination_wallet_id)'
            : '(t.source_wallet_id,t.destination_wallet_id)';
      conditions.push(
        `(journals && ARRAY(SELECT l.journal_id FROM ledger_lines l JOIN wallet_accounts w ON w.ledger_account_id=l.ledger_account_id WHERE w.customer_id::text = ANY(${owned}) ${line})
          OR (type='WALLET_TRANSFER' AND id IN (SELECT t.id FROM transfers t JOIN wallet_accounts w ON w.id IN ${ends} WHERE w.customer_id::text = ANY(${owned}))))`,
      );
      if (direction === 'IN') conditions.push(`type <> 'WALLET_TO_BANK'`);
    }
    for (const [key, comparison] of [
      ['minAmount', '>='],
      ['maxAmount', '<='],
    ] as const) {
      const amount = q[key];
      if (!amount) continue;
      if (!/^\d{1,15}$/.test(amount))
        throw new BadRequestException(`${key} must be a whole number of kobo`);
      add(`amount_minor::bigint ${comparison} ?::bigint`, amount);
    }
    if (q.account) {
      const account = q.account.replace(/\s/g, '');
      if (!/^\d{4,10}$/.test(account))
        throw new BadRequestException('Enter the account number, or at least its last four digits');
      values.push(`%${account}`);
      conditions.push(
        `(type='WALLET_TO_BANK' AND id IN (SELECT c.id FROM financial_commitments c JOIN banking_outbound_operations b ON b.external_operation_id=c.external_operation_id WHERE b.destination_account_number LIKE $${values.length}))`,
      );
    }
    if (q.from) add('created_at >= ?::timestamptz', lagosBoundary(q.from));
    if (q.to) {
      const end = lagosBoundary(q.to);
      add("created_at < (?::timestamptz + interval '1 day')", end);
    }
    if (q.from && q.to && q.from > q.to) throw new BadRequestException('Date range is reversed');
    const limit = q.limit === undefined ? 20 : Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new BadRequestException('limit must be 1–100');
    if (q.cursor) {
      let cursor: { at: string; type: string; id: string };
      try {
        cursor = JSON.parse(Buffer.from(q.cursor, 'base64url').toString()) as typeof cursor;
      } catch {
        throw new BadRequestException('Invalid cursor');
      }
      if (
        !cursor ||
        typeof cursor.id !== 'string' ||
        typeof cursor.type !== 'string' ||
        typeof cursor.at !== 'string' ||
        !UUID.test(cursor.id) ||
        !HISTORY_TYPES.includes(cursor.type) ||
        !Number.isFinite(Date.parse(cursor.at))
      )
        throw new BadRequestException('Invalid cursor');
      values.push(cursor.at, cursor.type, cursor.id);
      conditions.push(
        `(created_at,type,id) < ($${values.length - 2}::timestamptz,$${values.length - 1},$${values.length}::uuid)`,
      );
    }
    values.push(limit + 1);
    const rows: Record<string, unknown>[] = await this.db.query(
      `${HISTORY_LIST_SQL} SELECT id,type,status,reference,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt",created_at AS "createdAt",amount_minor AS "amountMinor",fee_minor AS "feeMinor",currency,journals FROM scoped ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''} ORDER BY created_at DESC,type DESC,id DESC LIMIT $${values.length}`,
      values,
    );
    const more = rows.length > limit;
    const shown = rows.slice(0, limit);
    const names = req.authorizationPrincipal!.scopes.includes('customer.view')
      ? await this.partyNames(shown)
      : new Map<string, PartyPair>();
    const items = shown.map(({ journals: _journals, ...row }) => ({
      ...row,
      reference: plainReference(row.reference as string | null),
      from: names.get(String(row.id))?.from ?? null,
      to: names.get(String(row.id))?.to ?? null,
    })) as unknown as HistoryListPage['items'];
    const last = items[items.length - 1]!;
    return {
      items,
      nextCursor: more
        ? Buffer.from(
            JSON.stringify({
              at: (last as unknown as Record<string, unknown>).cursorAt,
              type: last.type,
              id: last.id,
            }),
          ).toString('base64url')
        : null,
    };
  }

  /** Customers whose name contains the text, or who own the whole phone number typed. */
  private async findParties(term: string): Promise<string[]> {
    if (term.length < 2 || term.length > 160)
      throw new BadRequestException('Enter at least two characters of a name, or a phone number');
    const phone = completePhone(term);
    const rows: Array<{ id: string }> = await this.db.query(
      phone
        ? `SELECT c.id FROM customers c WHERE ${ownsPhoneSql('c.id', '$1')} LIMIT 200`
        : `SELECT DISTINCT p.customer_id AS id FROM customer_profiles p
            WHERE p.is_active = TRUE AND p.deleted_at IS NULL
              AND strpos(lower(concat_ws(' ', p.display_name, p.legal_name)), lower($1)) > 0 LIMIT 200`,
      [phone ?? term],
    );
    return rows.map((row) => row.id);
  }

  /** Who paid and who received, for the rows on one page: a name, and enough detail to be sure. */
  private async partyNames(rows: Record<string, unknown>[]): Promise<Map<string, PartyPair>> {
    const parties = new Map<string, PartyPair>();
    if (rows.length === 0) return parties;
    const pairs = rows.flatMap((row) =>
      ((row.journals as Array<string | null> | null) ?? [])
        .filter((journal): journal is string => Boolean(journal))
        .map((journal) => [String(row.id), journal] as const),
    );
    const idsOf = (type: string) => rows.filter((row) => row.type === type).map((row) => row.id);
    const bankOut = idsOf('WALLET_TO_BANK');
    const wallets: PartyRow[] = await this.db.query(
      `WITH party AS (
         SELECT t.id AS row_id, 'from' AS side, w.customer_id::text AS owner_id
           FROM transfers t JOIN wallet_accounts w ON w.id=t.source_wallet_id WHERE t.id = ANY($1::uuid[])
         UNION SELECT t.id, 'to', w.customer_id::text
           FROM transfers t JOIN wallet_accounts w ON w.id=t.destination_wallet_id WHERE t.id = ANY($1::uuid[])
         UNION SELECT k.row_id, CASE WHEN l.direction='DEBIT' THEN 'from' ELSE 'to' END, w.customer_id::text
           FROM unnest($2::uuid[],$3::uuid[]) AS k(row_id,journal_id)
           JOIN ledger_lines l ON l.journal_id=k.journal_id
           JOIN wallet_accounts w ON w.ledger_account_id=l.ledger_account_id
       )
       SELECT DISTINCT party.row_id, party.side,
              COALESCE(p.display_name,p.legal_name,a.business_name) AS name,
              CASE WHEN ag.id IS NOT NULL THEN 'Agent'
                   ELSE 'Phone ending ' || (SELECT right(regexp_replace(c.value,'[^0-9]','','g'),4)
                     FROM customer_contact_methods c WHERE c.customer_id::text=party.owner_id AND c.type='PHONE'
                       AND c.deleted_at IS NULL ORDER BY c.is_primary DESC, c.created_at DESC LIMIT 1) END AS detail
         FROM party
         LEFT JOIN customer_profiles p ON p.customer_id::text=party.owner_id AND p.is_active = TRUE AND p.deleted_at IS NULL
         LEFT JOIN agents ag ON ag.id::text=party.owner_id
         LEFT JOIN agent_applications a ON a.id=ag.origin_application_id`,
      [rows.map((row) => row.id), pairs.map(([id]) => id), pairs.map(([, journal]) => journal)],
    );
    const banks: PartyRow[] = bankOut.length
      ? await this.db.query(
          `SELECT c.id AS row_id, 'to' AS side, b.destination_account_name AS name,
                  concat_ws(' ', COALESCE((SELECT k.bank_name FROM banks k WHERE k.bank_code=b.destination_bank_code LIMIT 1),'Bank account'),
                    'ending ' || right(b.destination_account_number,4)) AS detail
             FROM financial_commitments c
             JOIN banking_outbound_operations b ON b.external_operation_id=c.external_operation_id
            WHERE c.id = ANY($1::uuid[])`,
          [bankOut],
        )
      : [];
    const cashOut = idsOf('CASH_TO_CASH');
    const cash: PartyRow[] = cashOut.length
      ? await this.db.query(
          `SELECT t.id AS row_id, 'to' AS side, 'Cash pickup' AS name,
                  'Phone ending ' || right(t.beneficiary_phone,4) AS detail
             FROM cash_to_cash_transfers t WHERE t.id = ANY($1::uuid[])`,
          [cashOut],
        )
      : [];
    const isBankOut = new Set(bankOut.map(String));
    const write = ({ row_id, side, name, detail }: PartyRow) => {
      const entry = parties.get(row_id) ?? { from: null, to: null };
      entry[side] = name || detail ? { name: name ?? 'No name yet', detail } : null;
      parties.set(row_id, entry);
    };
    // A returned bank transfer credits the sender again; they are still the sender.
    wallets.filter((row) => !(row.side === 'to' && isBankOut.has(row.row_id))).forEach(write);
    [...banks, ...cash].forEach(write);
    return parties;
  }

  @Get(':type/:id')
  async detail(@Req() req: Request, @Param('type') type: string, @Param('id') id: string) {
    const values = await this.scope(req);
    if (!HISTORY_TYPES.includes(type) || !UUID.test(id))
      throw new BadRequestException('Invalid transaction key');
    const rows: Record<string, unknown>[] = await this.db.query(
      `${HISTORY_SQL} SELECT id,type,status,reference,created_at AS "createdAt",completed_at AS "completedAt",amount_minor AS "amountMinor",fee_minor AS "feeMinor",vat_minor AS "vatMinor",currency,institution_id AS "institutionId",investigation, CASE WHEN $5::boolean THEN journals ELSE NULL END AS journals FROM scoped WHERE (type=$3 AND id=$4::uuid) OR
 ($3='AGENT_FUNDING' AND type='BANK_TO_WALLET' AND EXISTS (
 SELECT 1 FROM banking_inbound_float_links identity WHERE identity.payment_id=scoped.id AND identity.float_receipt_id=$4::uuid))`,
      [...values, type, id, req.authorizationPrincipal!.scopes.includes('ledger.view')],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException('Transaction not found');
    row.reference = plainReference(row.reference as string | null);
    if (!req.authorizationPrincipal!.scopes.includes('customer.view')) return row;
    const journals: Array<{ journals: string[] | null }> = await this.db.query(
      `${HISTORY_LIST_SQL} SELECT journals FROM scoped WHERE type=$3 AND id=$4::uuid`,
      [...values, row.type, row.id],
    );
    const names = await this.partyNames([{ ...row, journals: journals[0]?.journals ?? null }]);
    return { ...row, from: null, to: null, ...names.get(String(row.id)) };
  }
}
