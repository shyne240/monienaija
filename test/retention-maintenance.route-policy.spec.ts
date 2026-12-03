import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';
import { RETENTION_MAINTENANCE_CAPABILITY } from '../src/maturity/retention.service';

/**
 * ARENA 12 — retention maintenance route registration.
 *
 * `POST /api/v1/internal/maintenance/execute` is the only route that can delete audit evidence
 * (`SET LOCAL app.audit_retention_delete = 'on'` + `DELETE FROM audit_events`). Before this task it
 * fell through to the generic `/api/v1/internal/` branch, which authenticates a workforce caller
 * without constraining the capability: `requiredScopes: ['internal:access']` is granted to no
 * catalogue role, and `RuntimeAccessGuard` only enforces gates a policy actually declares. These
 * assertions pin the explicit registration and the function gate so the surface cannot silently
 * drift back to the catch-all.
 */
const registry = new RoutePolicyRegistry();
const CAPABILITY = 'reconciliation.settlement_report.review';

describe('retention maintenance route policies', () => {
  it.each([
    ['GET', '/api/v1/internal/maintenance/preview', 'internal-maintenance-preview'],
    ['POST', '/api/v1/internal/maintenance/execute', 'internal-maintenance-execute'],
  ])('%s %s declares the evidence-governance capability', (method, url, resourceType) => {
    const resolution = registry.resolve({ method, url });
    expect(resolution.public).toBe(false);
    expect(resolution.authenticationMode).toBe('WORKFORCE_SESSION');
    expect(resolution.resourceType).toBe(resourceType);
    expect(resolution.policy?.requiredFunctions).toEqual([CAPABILITY]);
    expect(resolution.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'SERVICE', 'PRIVILEGED']);
    expect(resolution.policy?.action).toBe(`${method}:${url}`);
    expect(resolution.auditDeniedWorkforceFunction).toBe(true);
    expect(resolution.policy?.customerAccess).toBe('NONE');
    expect(resolution.policy?.agentAccess).toBe('NONE');
    expect(resolution.policy?.aggregatorAccess).toBe('NONE');
  });

  it('never admits SUPPORT to the destructive route', () => {
    const resolution = registry.resolve({
      method: 'POST',
      url: '/api/v1/internal/maintenance/execute',
    });
    expect(resolution.policy?.allowedPrincipalTypes).not.toContain('SUPPORT');
    expect(resolution.policy?.requiredFunctionsExemptPrincipalTypes).toBeUndefined();
  });

  it('does not invent a GET route for execute, or a POST route for preview', () => {
    // Fastify cannot serve these (no matching handler), and resolving them to the maintenance
    // policy would claim a capability that does not exist. They fall to the generic branch.
    const unsupported: Array<[string, string]> = [
      ['GET', '/api/v1/internal/maintenance/execute'],
      ['POST', '/api/v1/internal/maintenance/preview'],
      ['HEAD', '/api/v1/internal/maintenance/execute'],
    ];
    for (const [method, url] of unsupported) {
      const resolution = registry.resolve({ method, url });
      expect(resolution.resourceType).toBe('internal-route');
    }
  });

  it('keeps the non-destructive M9 reads on the generic internal branch', () => {
    // Deliberate non-change: these projections were already reachable by any workforce session and
    // widening this task to re-gate them would change behaviour nobody asked to change.
    for (const url of [
      '/api/v1/internal/health-dashboard',
      '/api/v1/internal/acceptance',
      '/api/v1/internal/reports/daily',
    ]) {
      const resolution = registry.resolve({ method: 'GET', url });
      expect(resolution.resourceType).toBe('internal-route');
      expect(resolution.policy?.requiredFunctions ?? []).toEqual([]);
    }
  });

  /**
   * The capability is declared twice by necessity: the registry states policies as string literals
   * (it must not import a feature module), and `RetentionService` exports the same value so the
   * controller handler gate and the registry policy cannot drift apart silently. If a later change
   * introduces a designated maintenance function, this assertion fails until both sites move
   * together — which is the point.
   */
  it('declares the same capability in the service and the route registry', () => {
    expect(CAPABILITY).toBe(RETENTION_MAINTENANCE_CAPABILITY);
    for (const url of [
      '/api/v1/internal/maintenance/preview',
      '/api/v1/internal/maintenance/execute',
    ]) {
      expect(
        registry.resolve({ method: url.endsWith('preview') ? 'GET' : 'POST', url }).policy
          ?.requiredFunctions,
      ).toEqual([RETENTION_MAINTENANCE_CAPABILITY]);
    }
  });
});
