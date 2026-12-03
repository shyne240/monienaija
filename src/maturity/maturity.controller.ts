import { Controller, Get, Post, Req } from '@nestjs/common';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { MaturityService } from './maturity.service';
import { OperationalReportService } from './operational-report.service';
import { RETENTION_MAINTENANCE_CAPABILITY } from './retention.service';

interface AuthenticatedRequest {
  headers?: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * ARENA 12 — retention maintenance is a privileged, audited operation.
 *
 * `POST /internal/maintenance/execute` deletes rows from `audit_events`, `outbox_events`,
 * `idempotency_records` and `operational_metrics` and is the only code path in the application
 * that can remove audit evidence (the `audit_events_are_immutable` trigger admits DELETE only
 * inside this transaction). It previously had **no authorization check at all** beyond proving the
 * caller held a valid workforce session: it fell through to the generic `/api/v1/internal/`
 * RoutePolicyRegistry branch, whose `requiredScopes: ['internal:access']` is granted to no
 * catalogue role and is therefore never actually evaluated for a WORKFORCE_SESSION route
 * (RuntimeAccessGuard only enforces `requiredFunctions`/`requiredRoles`/`requiredScopes` that a
 * policy *declares*, and the generic branch is exactly the one documented as unconstrained).
 *
 * Both routes now require `reconciliation.settlement_report.review` — the catalogue's
 * evidence-governance capability — held by FINANCE_CONTROLLER (APPROVE), and by no other seeded
 * role, including SUPER_ADMIN (which is not a superuser for catalogue functions; verified by
 * `test/retention-maintenance.route-policy.spec.ts` against the seed) — and
 * refuse SUPPORT and AGENT/CUSTOMER/AGGREGATOR principals outright. The capability, not the role
 * name, is the gate, so a future role granted that function inherits the ability to review what
 * maintenance would delete without a code change.
 *
 * The reads (`health-dashboard`, `acceptance`, `reports/*`) are unchanged: they are non-mutating
 * projections that other suites already exercise through a plain workforce session, and widening
 * this change to cover them would alter behaviour nobody asked to alter.
 */
@Controller('internal')
export class MaturityController {
  constructor(
    private readonly maturityService: MaturityService,
    private readonly reports: OperationalReportService,
    private readonly auth: AuthorizationService,
  ) {}

  @Get('health-dashboard')
  healthDashboard() {
    return this.maturityService.healthDashboard();
  }

  @Get('acceptance')
  acceptance() {
    return this.maturityService.acceptance();
  }

  @Get('maintenance/preview')
  async maintenancePreview(@Req() req: AuthenticatedRequest) {
    await this.requireRetentionAuthority(req, 'internal-maintenance-preview');
    return this.maturityService.previewRetention();
  }

  @Post('maintenance/execute')
  async maintenanceExecute(@Req() req: AuthenticatedRequest) {
    await this.requireRetentionAuthority(req, 'internal-maintenance-execute');
    return this.maturityService.executeRetention();
  }

  @Get('reports/daily')
  daily() {
    return this.reports.dailySummary();
  }

  @Get('reports/ledger')
  ledger() {
    return this.reports.ledgerSummary();
  }

  @Get('reports/wallets')
  wallets() {
    return this.reports.walletSummary();
  }

  @Get('reports/transfers')
  transfers() {
    return this.reports.transferSummary();
  }

  @Get('reports/deposits')
  deposits() {
    return this.reports.depositSummary();
  }

  @Get('reports/withdrawals')
  withdrawals() {
    return this.reports.withdrawalSummary();
  }

  @Get('reports/reconciliation')
  reconciliation() {
    return this.reports.reconciliationSummary();
  }

  @Get('reports/outbox')
  outbox() {
    return this.reports.outboxSummary();
  }

  @Get('reports/audit')
  audit() {
    return this.reports.auditSummary();
  }

  /**
   * Records an `AUTHORIZATION_DECISION` audit row on success and on denial, exactly as
   * `AuthorizationService.requireFunction` does for every other catalogue-gated route, and refuses
   * any principal type that cannot hold a catalogue function.
   */
  private requireRetentionAuthority(
    req: AuthenticatedRequest,
    resourceType: string,
  ): Promise<string> {
    return this.auth.requireFunction(
      req.authorizationPrincipal,
      RETENTION_MAINTENANCE_CAPABILITY,
      resourceType,
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    );
  }
}
