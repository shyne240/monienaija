import { Controller, Get, Post, Req, ServiceUnavailableException } from '@nestjs/common';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { MaturityService } from './maturity.service';
import { OperationalReportService } from './operational-report.service';
import { RETENTION_PREVIEW_CAPABILITY } from './retention.service';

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
 * An earlier revision then gated both routes on `reconciliation.settlement_report.review`. That
 * grant has been WITHDRAWN. It was a borrowed authority — the catalogue describes that function as
 * approving settlement-report reconciliation proposals, not as authority to destroy evidence — and
 * only FINANCE_CONTROLLER ever held it, so it also made retention unschedulable by a machine
 * identity. The current posture is:
 *
 *   - `POST maintenance/execute` is DISABLED. It refuses every caller with 503 and never invokes
 *     `RetentionService.execute()`. Execution returns only after a *designated* retention authority
 *     and an approved archive-and-retrieval process both exist.
 *   - `GET maintenance/preview` is available and gated on `diagnostics.view`, a READ-sensitivity
 *     capability. It is read-only.
 *
 * Both remain registered explicitly in `RoutePolicyRegistry` ahead of the `/internal/` catch-all.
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

  /**
   * ARENA 12 — destructive maintenance is DISABLED through the application.
   *
   * This route used to run the deletion behind the settlement-report review capability. That
   * capability was borrowed (the catalogue has no retention authority — see
   * `RETENTION_MAINTENANCE_CAPABILITY`), and borrowing it meant a reviewer-approval function
   * silently carried authority to destroy audit evidence. The interim grant is now withdrawn, and
   * the route refuses **every** caller — including a FINANCE_CONTROLLER, including SUPER_ADMIN —
   * until an approved retention authority exists and an approved archive-and-retrieval process
   * exists behind it.
   *
   * The refusal is deliberate dead-code-with-a-test rather than `@Post` deletion: removing the
   * route makes the refusal invisible, while keeping it means the exact reason is auditable, an
   * unauthenticated caller still gets 401 rather than 404, and re-enabling it is a visible,
   * reviewed change to one place. Deletion cannot be reached from HTTP by any principal.
   *
   * Note what this does and does not buy: it removes the *application* path to deletion. A
   * database role that can set `app.audit_retention_delete` can still delete rows directly; that
   * privilege gap is reported separately and is not something an HTTP guard can close.
   */
  @Post('maintenance/execute')
  maintenanceExecute(): never {
    throw new ServiceUnavailableException(
      'Retention maintenance execution is disabled: no approved retention authority and no ' +
        'approved archive-and-retrieval process. Preview remains available.',
    );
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
      RETENTION_PREVIEW_CAPABILITY,
      resourceType,
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    );
  }
}
