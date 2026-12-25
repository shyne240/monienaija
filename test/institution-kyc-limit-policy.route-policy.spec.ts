import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';

const registry = new RoutePolicyRegistry();
const institutionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const proposalId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const policyBase = `/api/v1/internal/institutions/${institutionId}/kyc-tier-limit-policy`;

describe('institutional KYC tier-limit policy route authorization', () => {
  it.each([
    ['GET', policyBase, 'limit.view'],
    ['GET', `${policyBase}/proposals`, 'limit.view'],
    ['GET', `${policyBase}/proposed-nigeria-mobile-money-defaults`, 'limit.view'],
  ])('%s %s requires %s rather than institution administration', (method, url, functionCode) => {
    const resolution = registry.resolve({ method, url: `${url}?page=1` });

    expect(resolution.public).toBe(false);
    expect(resolution.authenticationMode).toBe('WORKFORCE_SESSION');
    expect(resolution.resourceType).toBe('institution-kyc-tier-limit-policy');
    expect(resolution.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'PRIVILEGED']);
    expect(resolution.policy?.requiredFunctions).toEqual([functionCode]);
    expect(resolution.policy?.requiredRoles).toBeUndefined();
    expect(resolution.policy?.customerAccess).toBe('NONE');
  });

  it.each([
    // Any role with the box ticked may propose; the service checks which role that is.
    ['POST', `${policyBase}/proposals`, undefined],
    ['POST', `${policyBase}/proposals/${proposalId}/approve`, 'FINANCE_CONTROLLER'],
    ['POST', `${policyBase}/proposals/${proposalId}/reject`, 'FINANCE_CONTROLLER'],
  ])('%s %s requires limit.modify, %s, and MFA', (method, url, role) => {
    const resolution = registry.resolve({ method, url });

    expect(resolution.public).toBe(false);
    expect(resolution.authenticationMode).toBe('WORKFORCE_SESSION');
    expect(resolution.resourceType).toBe('institution-kyc-tier-limit-policy');
    expect(resolution.policy?.requiredFunctions).toEqual(['limit.modify']);
    expect(resolution.policy?.requiredRoles).toEqual(role ? [role] : undefined);
    expect(resolution.policy?.minimumAssurance).toBe('MFA');
  });

  it('leaves adjacent institution lifecycle routes on the institution-specific capability', () => {
    const resolution = registry.resolve({
      method: 'POST',
      url: `/api/v1/internal/institutions/${institutionId}/lifecycle/request`,
    });

    expect(resolution.resourceType).toBe('financial-institution');
    expect(resolution.policy?.requiredFunctions).toEqual(['institution.lifecycle.prepare']);
  });
});
