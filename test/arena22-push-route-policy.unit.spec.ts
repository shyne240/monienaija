import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';

/**
 * ARENA 22 (expansion) — route policy for the two push self-registration surfaces.
 *
 * These are cheap assertions guarding an expensive mistake: the staff route sits inside
 * `/api/v1/internal/`, whose generic fall-through admits SUPPORT and SERVICE and constrains no
 * action. If the explicit branch above it were ever removed or reordered, the route would silently
 * broaden. Asserting the resolved policy — not reading the source — is what makes that visible.
 */
describe('ARENA 22 — push self-registration route policies', () => {
  const registry = new RoutePolicyRegistry();
  const policyFor = (method: string, url: string) => registry.resolve({ method, url });

  it('the agent surface is AGENT SELF, like every other /agents/me route', () => {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const resolved = policyFor(method, '/api/v1/agents/me/push-tokens');
      expect(resolved.policy?.allowedPrincipalTypes).toEqual(['AGENT']);
      expect(resolved.policy?.agentAccess).toBe('SELF');
      expect(resolved.policy?.customerAccess).toBe('NONE');
    }
  });

  it('the agent surface is not reachable by a workforce principal', () => {
    const resolved = policyFor('POST', '/api/v1/agents/me/push-tokens');
    expect(resolved.policy?.allowedPrincipalTypes).not.toContain('OPERATOR');
    expect(resolved.policy?.allowedPrincipalTypes).not.toContain('PRIVILEGED');
    expect(resolved.policy?.allowedPrincipalTypes).not.toContain('SUPPORT');
  });

  it('the staff surface names only the two workforce-session principal types', () => {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const resolved = policyFor(method, '/api/v1/internal/notifications/me/push-tokens');
      expect(resolved.resourceType).toBe('staff-push-self-registration');
      expect(resolved.authenticationMode).toBe('WORKFORCE_SESSION');
      expect(resolved.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'PRIVILEGED']);
    }
  });

  it('the staff surface does NOT fall through to the broad internal catch-all', () => {
    const resolved = policyFor('POST', '/api/v1/internal/notifications/me/push-tokens');
    // The catch-all admits SUPPORT and SERVICE; this route must not.
    expect(resolved.policy?.allowedPrincipalTypes).not.toContain('SUPPORT');
    expect(resolved.policy?.allowedPrincipalTypes).not.toContain('SERVICE');
    expect(resolved.resourceType).not.toBe('internal-route');
  });

  it('the staff surface requires no function code, because it cannot send', () => {
    const resolved = policyFor('POST', '/api/v1/internal/notifications/me/push-tokens');
    expect(resolved.policy?.requiredFunctions ?? []).toEqual([]);
    // And it is not a send capability by another name.
    expect(JSON.stringify(resolved.policy)).not.toContain('notification.agent_send');
    expect(JSON.stringify(resolved.policy)).not.toContain('notification.staff_send');
  });

  it('a sibling internal route keeps its own policy, proving the branch is path-scoped', () => {
    const registry2 = new RoutePolicyRegistry();
    const templates = registry2.resolve({
      method: 'GET',
      url: '/api/v1/internal/notifications/templates',
    });
    expect(templates.resourceType).toBe('notification-registry');
    expect(templates.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'PRIVILEGED']);
  });
});
