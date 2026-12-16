import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';

const CUSTOMER_ID = '7a6f43de-1e3c-4d54-9c2d-8ecdbf20c49b';
const BASE = `/api/v1/customers/${CUSTOMER_ID}`;

describe('customer risk-profile read route policy', () => {
  const registry = new RoutePolicyRegistry();

  it.each([
    ['GET', `${BASE}/risk-profile`],
    ['GET', `${BASE}/risk-profile/history?limit=1`],
    // Fastify serves HEAD through the GET handler; it must inherit the same function gate.
    ['HEAD', `${BASE}/risk-profile`],
    ['HEAD', `${BASE}/risk-profile/history`],
  ])('%s %s requires the catalogue risk-profile function', (method, url) => {
    const result = registry.resolve({ method, url, params: { id: CUSTOMER_ID } });

    expect(result.public).toBe(false);
    expect(result.resourceType).toBe('customer-risk-profile');
    expect(result.resourceId).toBe(CUSTOMER_ID);
    expect(result.customerId).toBe(CUSTOMER_ID);
    expect(result.policy).toMatchObject({
      resourceType: 'customer-risk-profile',
      allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
      requiredFunctions: ['compliance.manage_risk_profile'],
      customerAccess: 'SELF',
    });
  });

  it.each([
    ['POST', `${BASE}/risk-profile`],
    ['PATCH', `${BASE}/risk-profile`],
    ['GET', `${BASE}/risk-profile/history/other`],
  ])('%s %s stays outside the new read-only policy', (method, url) => {
    const result = registry.resolve({ method, url, params: { id: CUSTOMER_ID } });

    expect(result.resourceType).toBe('customer');
    expect(result.policy?.requiredFunctions).toBeUndefined();
  });
});
