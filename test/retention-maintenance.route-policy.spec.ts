import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';
import { RETENTION_PREVIEW_CAPABILITY } from '../src/maturity/retention.service';

/**
 * ARENA 12 — retention maintenance route registration.
 *
 * `POST /api/v1/internal/maintenance/execute` is the only route that can reach
 * `DELETE FROM audit_events` (behind `SET LOCAL app.audit_retention_delete = 'on'`). It is now
 * DISABLED: the policy admits no principal type and requires no function — nothing satisfies it —
 * and the controller independently refuses with 503. These assertions pin both barriers and the
 * narrowed preview gate, so the surface cannot drift back to the `/internal/` catch-all (which
 * authenticates without constraining the capability) or back onto the borrowed settlement-review
 * function.
 *
 * The pre-change failure mode is worth restating: the route fell through to the generic branch,
 * `requiredScopes: ['internal:access']` is granted to no catalogue role, and `RuntimeAccessGuard`
 * only enforces gates a policy actually declares. So the fall-through was, in practice, "any valid
 * workforce session may delete audit evidence".
 */
const registry = new RoutePolicyRegistry();
const PREVIEW = '/api/v1/internal/maintenance/preview';
const EXECUTE = '/api/v1/internal/maintenance/execute';

describe('retention maintenance route policies', () => {
  describe('preview — read-only, narrowed to a READ-sensitivity capability', () => {
    it('requires diagnostics.view, not the borrowed settlement-review function', () => {
      const resolution = registry.resolve({ method: 'GET', url: PREVIEW });
      expect(resolution.public).toBe(false);
      expect(resolution.authenticationMode).toBe('WORKFORCE_SESSION');
      expect(resolution.resourceType).toBe('internal-maintenance-preview');
      expect(resolution.policy?.requiredFunctions).toEqual([RETENTION_PREVIEW_CAPABILITY]);
      expect(resolution.policy?.requiredFunctions).toEqual(['diagnostics.view']);
      // Specifically NOT the interim execution grant that was withdrawn.
      expect(resolution.policy?.requiredFunctions).not.toContain(
        'reconciliation.settlement_report.review',
      );
    });

    it('admits only workforce principal types', () => {
      const resolution = registry.resolve({ method: 'GET', url: PREVIEW });
      expect(resolution.policy?.allowedPrincipalTypes).toEqual([
        'OPERATOR',
        'SERVICE',
        'PRIVILEGED',
      ]);
      expect(resolution.policy?.customerAccess).toBe('NONE');
      expect(resolution.policy?.agentAccess).toBe('NONE');
      expect(resolution.policy?.aggregatorAccess).toBe('NONE');
      expect(resolution.auditDeniedWorkforceFunction).toBe(true);
    });
  });

  describe('execute — disabled', () => {
    it('admits no principal type at all', () => {
      const resolution = registry.resolve({ method: 'POST', url: EXECUTE });
      expect(resolution.public).toBe(false);
      // Empty allow-list: `policy.allowedPrincipalTypes && !includes(type)` denies everyone.
      expect(resolution.policy?.allowedPrincipalTypes).toEqual([]);
      expect(resolution.policy?.requiredFunctions).toEqual([]);
    });

    it('does not name any capability that would satisfy it', () => {
      const resolution = registry.resolve({ method: 'POST', url: EXECUTE });
      expect(resolution.policy?.requiredFunctions).not.toContain(
        'reconciliation.settlement_report.review',
      );
      expect(resolution.policy?.requiredFunctions).not.toContain(RETENTION_PREVIEW_CAPABILITY);
    });

    it('is registered explicitly rather than falling to the /internal/ catch-all', () => {
      const resolution = registry.resolve({ method: 'POST', url: EXECUTE });
      // The catch-all declares resourceType 'internal-route'; an explicit branch must not.
      expect(resolution.resourceType).toBe('internal-maintenance-execute');
      expect(resolution.resourceType).not.toBe('internal-route');
    });
  });

  it('does not invent a GET route for execute, or a POST route for preview', () => {
    // `resolve()` normalises HEAD to GET, so HEAD on execute must not resolve to a POST policy.
    expect(registry.resolve({ method: 'GET', url: EXECUTE }).resourceType).not.toBe(
      'internal-maintenance-execute',
    );
    expect(registry.resolve({ method: 'POST', url: PREVIEW }).resourceType).not.toBe(
      'internal-maintenance-preview',
    );
  });

  it('keeps the non-destructive M9 reads on the generic internal branch', () => {
    // Health/acceptance/reports are unchanged by this work and must not be swept into the gate.
    for (const url of [
      '/api/v1/internal/health-dashboard',
      '/api/v1/internal/acceptance',
      '/api/v1/internal/reports/daily',
    ]) {
      expect(registry.resolve({ method: 'GET', url }).resourceType).toBe('internal-route');
    }
  });

  /**
   * The preview capability is declared twice by necessity: the registry states policies as string
   * literals (it must not import a feature module), and `RetentionService` exports the same value so
   * the controller handler gate and the registry policy cannot drift apart silently.
   */
  it('declares the same preview capability in the service and the route registry', () => {
    expect(PREVIEW.length).toBeGreaterThan(0);
    expect(registry.resolve({ method: 'GET', url: PREVIEW }).policy?.requiredFunctions).toEqual([
      RETENTION_PREVIEW_CAPABILITY,
    ]);
  });
});
