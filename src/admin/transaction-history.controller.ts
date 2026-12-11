import {
  BadRequestException,
  Controller,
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

/**
 * N7 — reversal indication.
 *
 * A governed reversal posts a NEW journal whose `reversal_of_journal_id` points at the original
 * journal. Business status is never rewritten: `transfers.status` stays COMPLETED, because that
 * column records what the transfer itself did, not whether its ledger effect still stands.
 *
 * The authoritative relationship therefore lives only in the ledger, and the history read must
 * project it beside the business row rather than overwrite it:
 *
 *  - `reversalJournalId`  the compensating journal itself — disclosed only to `ledger.view`, so
 *                         the journal id is `NULL` for every other reader;
 *  - `reversed`           that a reversal exists — visible to anyone holding `transaction.view`,
 *                         because "this money came back" is transaction facts, not ledger internals;
 *  - `reversedAt`         when the reversal posted, on the same rule as `reversed`.
 *
 * Deliberately a `LATERAL … LIMIT 1` rather than a `LEFT JOIN`: the unique index
 * `uq_ledger_journals_reversal_of` allows at most one reversal per journal, and a lateral keeps
 * that guarantee explicit so a future relaxation of the index cannot silently duplicate business
 * rows in the history.
 */
export function reversalProjection(includeInvestigation: boolean) {
  // The READS below select `FROM reversal`, so the projection must name that relation. The
  // lateral inside the CTE calls its own row `rev`; hard-coding `rev.` here instead of the
  // relation the caller actually reads from produced `missing FROM-clause entry for table "rev"`.
  //
  // The list projection reads no journal id at all; only the boolean and the timestamp.
  return includeInvestigation
    ? `reversal.reversal_journal_id AS "reversalJournalId", reversal.reversal_posted_at AS "reversedAt", (reversal.reversal_journal_id IS NOT NULL) AS reversed`
    : `reversal.reversal_posted_at AS "reversedAt", (reversal.reversal_journal_id IS NOT NULL) AS reversed`;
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
 SELECT t.id, 'CASH_TO_CASH', t.status, COALESCE(t.reference,t.id::text), t.created_at,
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
 SELECT j.id,j.metadata->>'canonicalService',j.status::text,COALESCE(j.reference,j.id::text),j.created_at,j.posted_at,
 j.metadata->>'amountMinor','0','0',j.currency,j.institution_id,ARRAY[j.id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('agentId',j.metadata->>'agentId','customerId',COALESCE(j.metadata->>'customerId',j.metadata->>'recipientCustomerId'))` : 'NULL::jsonb'}
 FROM ledger_journals j WHERE j.metadata->>'canonicalService' IN ('CASH_IN','CASH_OUT') AND j.reversal_of_journal_id IS NULL
 UNION ALL
 SELECT fc.id,'WALLET_TO_BANK',fc.state,COALESCE(bo.operation_reference,fc.id::text),fc.created_at,fc.resolved_at,
 COALESCE(fb.beneficiary_amount_minor,fa.amount_minor)::text,fb.service_fee_minor::text,fb.tax_minor::text,fa.currency,
 j.institution_id,ARRAY[fc.reservation_journal_id,fc.resolution_journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('principalType',fa.principal_type,'partyId',fa.principal_id,'walletId',fa.wallet_account_id,'providerReference',bo.provider_transaction_reference,'providerState',bo.state,'externalOperationId',fc.external_operation_id,'totalDebitMinor',fb.customer_debit_minor::text)` : 'NULL::jsonb'}
 FROM financial_commitments fc JOIN financial_authorizations fa ON fa.id=fc.authorization_id
 JOIN ledger_journals j ON j.id=fc.reservation_journal_id
 LEFT JOIN LATERAL (SELECT b.* FROM banking_outbound_operations b WHERE b.external_operation_id=fc.external_operation_id ORDER BY b.created_at,b.id LIMIT 1) bo ON true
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
 SELECT r.id,'CUSTOMER_FUNDING',r.status::text,r.reference,r.created_at,COALESCE(r.approved_at,r.rejected_at),r.amount_minor::text,NULL::text,NULL::text,r.currency,COALESCE(scope.institution_id,j.institution_id),ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('customerId',r.customer_id,'channel',r.channel,'externalReference',r.external_reference,'makerId',r.maker_id,'checkerId',r.checker_id,'rejectionReason',r.rejection_reason,'scopeEvidenceId',scope.attribution_id,'scopeCapturedAt',scope.captured_at)` : 'NULL::jsonb'}
 FROM customer_funding_requests r LEFT JOIN ledger_journals j ON j.id=r.journal_id
 LEFT JOIN customer_funding_scope_evidence scope ON scope.request_id=r.id
 UNION ALL
 SELECT r.id,CASE r.direction WHEN 'FUND' THEN 'AGENT_FUNDING' ELSE 'AGENT_DEFUNDING' END,r.status,r.reference,r.created_at,COALESCE(r.executed_at,r.rejected_at),r.amount_minor::text,NULL::text,NULL::text,r.currency,j.institution_id,ARRAY[r.journal_id]::uuid[],
 ${includeInvestigation ? `jsonb_build_object('agentId',r.agent_id,'approvalId',r.approval_id,'makerId',r.maker_principal_id,'checkerId',r.checker_principal_id,'rejectionReason',r.rejection_reason)` : 'NULL::jsonb'}
 FROM agent_funding_requests r LEFT JOIN ledger_journals j ON j.id=r.journal_id
), scoped AS (SELECT * FROM history h WHERE ($1::boolean OR EXISTS (
 SELECT 1 FROM workforce_institution_assignments a WHERE a.principal_id=$2 AND a.status='ACTIVE' AND a.institution_id=h.institution_id
))), reversal AS (
 -- One reversal per journal, by unique index; lateral keeps that explicit.
 SELECT s.*, rev.id AS reversal_journal_id, rev.posted_at AS reversal_posted_at
 FROM scoped s LEFT JOIN LATERAL (
   SELECT j.id, j.posted_at FROM ledger_journals j
   WHERE j.reversal_of_journal_id = ANY(s.journals)
   ORDER BY j.posted_at DESC, j.id DESC LIMIT 1
 ) rev ON true
)`;
}
// List reads do not need detail-only JSON or cash-to-cash audit subqueries.
// Keep source joins, historical scope, fees and business identities exactly shared.
export const HISTORY_SQL = historySql(true);
export const HISTORY_LIST_SQL = historySql(false);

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
      add('reference = ?', q.reference.trim());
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
      `${HISTORY_LIST_SQL} SELECT id,type,status,reference,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt",created_at AS "createdAt",amount_minor AS "amountMinor",fee_minor AS "feeMinor",currency,${reversalProjection(false)} FROM reversal ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''} ORDER BY created_at DESC,type DESC,id DESC LIMIT $${values.length}`,
      values,
    );
    const more = rows.length > limit;
    const items = rows.slice(0, limit) as unknown as HistoryListPage['items'];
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
  @Get(':type/:id')
  async detail(@Req() req: Request, @Param('type') type: string, @Param('id') id: string) {
    const values = await this.scope(req);
    if (!HISTORY_TYPES.includes(type) || !UUID.test(id))
      throw new BadRequestException('Invalid transaction key');
    // `ledger.view` decides whether the reversal JOURNAL raises its hand, not whether the reversal
    // is knowable at all. Staff with only `transaction.view` still learn that the money came back.
    const canViewLedger = req.authorizationPrincipal!.scopes.includes('ledger.view');
    const rows: Record<string, unknown>[] = await this.db.query(
      `${HISTORY_SQL} SELECT id,type,status,reference,created_at AS "createdAt",completed_at AS "completedAt",amount_minor AS "amountMinor",fee_minor AS "feeMinor",vat_minor AS "vatMinor",currency,institution_id AS "institutionId",investigation,${reversalProjection(true)}, CASE WHEN $5::boolean THEN journals ELSE NULL END AS journals FROM reversal WHERE (type=$3 AND id=$4::uuid) OR
 ($3='AGENT_FUNDING' AND type='BANK_TO_WALLET' AND EXISTS (
 SELECT 1 FROM banking_inbound_float_links identity WHERE identity.payment_id=reversal.id AND identity.float_receipt_id=$4::uuid))`,
      [...values, type, id, canViewLedger],
    );
    if (!rows.length) throw new NotFoundException('Transaction not found');
    const row = rows[0] as Record<string, unknown>;
    // Defence in depth: the SQL projects the id, this strips it. A principal without ledger.view
    // must never receive a reversal journal id from this route, whatever the query returns.
    if (!canViewLedger) delete row.reversalJournalId;
    return row;
  }
}
