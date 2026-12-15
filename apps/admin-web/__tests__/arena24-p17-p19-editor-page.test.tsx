import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';

import { CommercialAuthoringDrawer } from '../src/screens/authenticated/CommercialAuthoringDrawer';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

function session(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'editor-page',
    sessionId: 'editor-page',
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'editor-page',
      audience: 'workforce-admin',
      roles: ['FINANCE_PREPARER'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: false,
    } as never,
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  session(['commission_rule.create', 'commission_rule.modify', 'product.view']);
  (ApiClient.get as jest.Mock).mockImplementation(() =>
    Promise.resolve({ data: [], page: 1, hasNextPage: false, entries: [] }),
  );
});

describe('approved P17–P19 editor composition', () => {
  it('renders the commission editor as a page with breadcrumb, title and a side column', async () => {
    const { container } = render(
      <CommercialAuthoringDrawer
        presentation="page"
        domain="commissions"
        mode="create"
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Commission rule editor' })).toBeTruthy();
    // Not a dialog: the editor is a page section.
    expect(screen.queryByRole('dialog')).toBeNull();
    const side = container.querySelector('.commercial-editor-page__side');
    expect(side).not.toBeNull();
    expect(side!.querySelector('aside[aria-label="After application"]')).not.toBeNull();
    // The after-application panel is outside the form, so it stays visible during review.
    expect(container.querySelector('form aside[aria-label="After application"]')).toBeNull();
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
  });

  it('keeps the drawer presentation and its dialog for the existing surface', () => {
    render(
      <CommercialAuthoringDrawer
        domain="rewards"
        mode="create"
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: /authoring/i })).toBeTruthy();
  });

  it('titles the reward and product editors for their own rule types', () => {
    const { unmount } = render(
      <CommercialAuthoringDrawer
        presentation="page"
        domain="rewards"
        mode="create"
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Reward rule editor' })).toBeTruthy();
    unmount();
    render(
      <CommercialAuthoringDrawer
        presentation="page"
        domain="products"
        mode="modify"
        record={{ code: 'CUSTOMER_FUNDING', name: 'Customer Funding', version: 2 }}
        onClose={jest.fn()}
        onRequested={jest.fn()}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Product configuration editor' })).toBeTruthy();
  });
});
