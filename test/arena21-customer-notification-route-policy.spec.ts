import { AuthorizationService } from '../src/authorization/authorization.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { RoutePolicyRegistry } from '../src/authorization/route-policy-registry';
import {
  AUTHORIZATION_FUNCTION_SEED,
  AUTHORIZATION_ROLE_FUNCTION_SEED,
} from '../src/authorization-catalogue/authorization-catalogue.seed';

const customerId = '2a5a9d28-a827-4774-bfeb-2cc02db85cbc';
const previewId = '83e2f51e-8781-49d6-a2b6-5918af11c4c0';

describe('Arena 21 Customer 360 notification authorization', () => {
  const registry = new RoutePolicyRegistry();

  it('requires notification.view_deliveries for customer-scoped history', () => {
    const resolved = registry.resolve({
      method: 'GET',
      url: `/api/v1/internal/customers/${customerId}/notifications`,
      params: { customerId },
    });
    expect(resolved.authenticationMode).toBe('WORKFORCE_SESSION');
    expect(resolved.resourceType).toBe('customer-notification-history');
    expect(resolved.policy?.requiredFunctions).toEqual(['notification.view_deliveries']);
    expect(resolved.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'PRIVILEGED']);
    expect(resolved.policy?.customerAccess).toBe('SELF');
    expect(resolved.customerId).toBe(customerId);
  });

  it.each([
    [
      'POST',
      `/api/v1/internal/customers/${customerId}/notifications/previews`,
      'customer-notification-preview',
    ],
    [
      'POST',
      `/api/v1/internal/customers/${customerId}/notifications/previews/${previewId}/confirm`,
      'customer-notification-send',
    ],
  ])('requires notification.customer_send for %s %s', (method, url, resourceType) => {
    const resolved = registry.resolve({
      method,
      url,
      params: { customerId, previewId },
    });
    expect(resolved.authenticationMode).toBe('WORKFORCE_SESSION');
    expect(resolved.resourceType).toBe(resourceType);
    expect(resolved.policy?.requiredFunctions).toEqual(['notification.customer_send']);
    expect(resolved.policy?.allowedPrincipalTypes).toEqual(['OPERATOR', 'PRIVILEGED']);
  });

  it('allows a workforce principal with the send function through the customer route guard', () => {
    const resolved = registry.resolve({
      method: 'POST',
      url: `/api/v1/internal/customers/${customerId}/notifications/previews`,
      params: { customerId },
    });
    const auth = new AuthorizationService({} as never, {} as never);
    const operator: AuthorizationPrincipal = {
      type: 'OPERATOR',
      principalId: 'workforce:operations-test',
      roles: ['OPERATIONS'],
      scopes: ['notification.customer_send'],
      customerAccess: 'NONE',
    };
    const requestResource = { type: resolved.resourceType, customerId };

    expect(auth.evaluate(operator, resolved.policy, requestResource).allowed).toBe(true);
    expect(
      auth.evaluate({ ...operator, scopes: [] }, resolved.policy, requestResource),
    ).toMatchObject({ allowed: false, reason: 'FUNCTION_MISSING' });
    expect(
      auth.evaluate({ ...operator, type: 'SUPPORT' }, resolved.policy, requestResource),
    ).toMatchObject({ allowed: false, reason: 'PRINCIPAL_TYPE_DENIED' });
  });

  it('keeps the new send capability separate from notification.test_send and grants only two roles', () => {
    const fn = AUTHORIZATION_FUNCTION_SEED.find(
      (entry) => entry.functionCode === 'notification.customer_send',
    );
    expect(fn).toMatchObject({
      sensitivity: 'OPERATIONAL',
      v1Status: 'IMPLEMENTED',
      assignable: true,
    });

    const grants = AUTHORIZATION_ROLE_FUNCTION_SEED.filter(
      (entry) => entry.functionCode === 'notification.customer_send',
    ).map((entry) => `${entry.roleKey}:${entry.accessType}`);
    expect(grants.sort()).toEqual(['OPERATIONS:EXECUTE', 'SUPER_ADMIN:EXECUTE']);
  });
});
