import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { CommercialAuthoringDrawer } from '../src/screens/authenticated/CommercialAuthoringDrawer';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

function session(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'authoring',
    sessionId: 'authoring',
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'authoring',
      audience: 'workforce-admin',
      roles: ['FINANCE_PREPARER'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: false,
    } as never,
  });
}

const productPage = {
  data: [
    { code: 'WALLET_TRANSFER', name: 'Wallet Transfer' },
    { code: 'CASH_TO_CASH', name: 'Cash to Cash' },
  ],
  page: 1,
  hasNextPage: false,
};

beforeEach(() => {
  jest.resetAllMocks();
  session(['reward_rule.create', 'reward_rule.modify', 'product.view', 'product_catalog.view']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('/internal/products')) return Promise.resolve(productPage);
    return Promise.resolve({ entries: [] });
  });
});

describe('reward authoring in operator units', () => {
  it('offers an authorized product by name and labels percent and the per-reward maximum', async () => {
    render(
      <CommercialAuthoringDrawer
        domain="rewards"
        mode="create"
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );

    const product = (await screen.findByLabelText(/^Product/)) as HTMLSelectElement;
    await waitFor(() => expect(product.options.length).toBeGreaterThan(1));
    expect(Array.from(product.options).map((o) => o.textContent)).toContain('Wallet Transfer');
    // No free-text product code is offered to an entitled operator.
    expect(product.tagName).toBe('SELECT');

    expect(screen.getByLabelText(/Percentage \(%\)/)).toBeTruthy();
    expect(screen.getByLabelText(/Maximum per reward \(NGN\)/)).toBeTruthy();
    // A picker with an explicit empty choice — never a prefilled arbitrary code.
    expect(Array.from(product.options).map((o) => o.textContent)).toContain('Choose a product');
  });

  it('reopens a stored rule with the same percent and amount, and names a missing catalogue product', async () => {
    render(
      <CommercialAuthoringDrawer
        domain="rewards"
        mode="modify"
        record={{
          id: '11111111-1111-4111-8111-111111111111',
          version: 3,
          productCode: 'OLD_P2P',
          productName: null,
          currency: 'NGN',
          beneficiaryType: 'CUSTOMER',
          rewardType: 'CASHBACK',
          calculationModel: 'PERCENTAGE_MAX',
          calculationBasis: 'PRINCIPAL',
          percentageBps: 50,
          maximumRewardMinor: '20000',
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          isActive: true,
        }}
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );

    expect(
      await screen.findByDisplayValue('OLD_P2P — no longer in the product catalogue'),
    ).toBeTruthy();
    expect((screen.getByLabelText(/Percentage \(%\)/) as HTMLInputElement).value).toBe('0.5');
    expect((screen.getByLabelText(/Maximum per reward \(NGN\)/) as HTMLInputElement).value).toBe(
      '200.00',
    );
  });

  it('reviews and submits the stored contract, not the operator text', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({
      approvalId: '22222222-2222-4222-8222-222222222222',
      status: 'REQUESTED',
      actionType: 'REWARD_RULE_CREATE',
      resourceType: 'REWARD_RULE',
      resourceId: null,
    });
    render(
      <CommercialAuthoringDrawer
        domain="rewards"
        mode="create"
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );

    const product = (await screen.findByLabelText(/^Product/)) as HTMLSelectElement;
    await waitFor(() => expect(product.options.length).toBeGreaterThan(1));
    fireEvent.change(product, { target: { value: 'WALLET_TRANSFER' } });
    fireEvent.change(document.querySelector('select[name="beneficiaryType"]')!, {
      target: { value: 'CUSTOMER' },
    });
    fireEvent.change(document.querySelector('select[name="rewardType"]')!, {
      target: { value: 'CASHBACK' },
    });
    fireEvent.change(document.querySelector('select[name="calculationModel"]')!, {
      target: { value: 'PERCENTAGE_MAX' },
    });
    fireEvent.change(document.querySelector('select[name="calculationBasis"]')!, {
      target: { value: 'PRINCIPAL' },
    });
    fireEvent.change(document.querySelector('input[name="percentageBps"]')!, {
      target: { value: '0.5' },
    });
    fireEvent.change(document.querySelector('input[name="maximumRewardMinor"]')!, {
      target: { value: '200.00' },
    });
    fireEvent.change(document.querySelector('input[name="effectiveFrom"]')!, {
      target: { value: '2026-12-01T00:00' },
    });
    fireEvent.change(document.querySelector('textarea[name="reason"]')!, {
      target: { value: 'Synthetic review: 0.5% cashback capped at 200 naira per reward' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Review reward proposal/i }));

    const readback = await screen.findByTestId('reward-terms');
    expect(readback.textContent).toContain('Wallet Transfer');
    expect(readback.textContent).toContain('0.5%');
    expect(readback.textContent).toContain('₦200.00');
    expect(readback.textContent).toContain('Maximum per reward');

    fireEvent.click(screen.getByRole('button', { name: /Submit for approval/i }));
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalled());

    const body = (ApiClient.post as jest.Mock).mock.calls[0][1] as Record<string, unknown>;
    expect(body.percentageBps).toBe(50);
    expect(body.maximumRewardMinor).toBe('20000');
    expect(body.productCode).toBe('WALLET_TRANSFER');
  });
});
