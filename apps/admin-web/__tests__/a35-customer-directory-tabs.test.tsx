import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';

import { CustomerDirectoryScreen } from '../src/screens/authenticated/CustomerDirectoryScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

function directoryResponse() {
  return {
    data: [],
    total: 0,
    page: 1,
    limit: 20,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

function setPrincipal(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'synthetic-workforce-token',
    sessionId: 'synthetic-session',
    principal: {
      type: 'OPERATOR',
      principalId: 'issuer:synthetic-operator',
      sessionId: 'synthetic-session',
      audience: 'workforce-admin',
      roles: ['OPERATIONS'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
    error: null,
  });
}

const DIRECTORY_SCOPES = [
  'customer.view',
  'customer.create',
  'customer.view_contact_methods',
  'customer.view_transactions',
];

type Rect = { left: number; right: number; top: number; bottom: number };

function mockRect(el: Element, rect: Rect) {
  el.getBoundingClientRect = () =>
    ({
      ...rect,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

/**
 * Fake a strip that scrolls: container visible window 16..374 (390px compact page
 * with 16px gutters) and tab buttons laid out exactly as measured on the real
 * 390px page before the fix — "Suspended" (310..390) and "Closed" (408..441)
 * fall outside the window.
 */
function mockStripGeometry(container: HTMLElement) {
  mockRect(container, { left: 16, right: 374, top: 100, bottom: 142 });
  const geometry: Record<string, Rect> = {
    'All Customers': { left: 16, right: 118, top: 100, bottom: 142 },
    Active: { left: 136, right: 181, top: 100, bottom: 142 },
    'Pending KYC': { left: 199, right: 292, top: 100, bottom: 142 },
    Suspended: { left: 310, right: 390, top: 100, bottom: 142 },
    Closed: { left: 408, right: 457, top: 100, bottom: 142 },
  };
  const buttons = Array.from(container.querySelectorAll('button'));
  for (const button of buttons) {
    const rect = geometry[(button.textContent || '').trim()];
    if (rect) mockRect(button, rect);
  }
}

describe('A35 Customer directory quick-filter tabs (compact readability)', () => {
  let scrollSpy: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    setPrincipal(DIRECTORY_SCOPES);
    (ApiClient.get as jest.Mock).mockResolvedValue(directoryResponse());
    // jsdom has no scrollIntoView; the reveal contract is observed through this stub.
    scrollSpy = jest.fn();
    (Element.prototype as unknown as { scrollIntoView: jest.Mock }).scrollIntoView = scrollSpy;
  });

  afterEach(() => {
    delete (Element.prototype as unknown as { scrollIntoView?: jest.Mock }).scrollIntoView;
  });

  test('renders all five quick-filter labels with the existing toggle contract', async () => {
    const view = render(<CustomerDirectoryScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());

    const strip = view.container.querySelector('.one-directory-tabs') as HTMLElement;
    expect(strip.getAttribute('aria-label')).toBe('Quick customer filters');
    const labels = Array.from(strip.querySelectorAll('button')).map((b) =>
      (b.textContent || '').trim(),
    );
    expect(labels).toEqual(['All Customers', 'Active', 'Pending KYC', 'Suspended', 'Closed']);
    const pressedLabels = Array.from(strip.querySelectorAll('button'))
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => (b.textContent || '').trim());
    expect(pressedLabels).toEqual(['All Customers']); // no filters applied = all customers
  });

  test('keeps the existing status/kycStatus query keys for every quick filter', async () => {
    const view = render(<CustomerDirectoryScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    const strip = view.container.querySelector('.one-directory-tabs') as HTMLElement;
    const button = (label: string) =>
      Array.from(strip.querySelectorAll('button')).find(
        (b) => (b.textContent || '').trim() === label,
      ) as HTMLButtonElement;

    fireEvent.click(button('Active'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&status=ACTIVE'),
    );
    fireEvent.click(button('Pending KYC'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&kycStatus=PENDING'),
    );
    fireEvent.click(button('Suspended'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&status=SUSPENDED'),
    );
    fireEvent.click(button('Closed'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&status=CLOSED'),
    );
    fireEvent.click(button('All Customers'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20'),
    );

    // The fix is presentation-only: no writes of any kind.
    expect(ApiClient.post).not.toHaveBeenCalled();
    expect(ApiClient.put).not.toHaveBeenCalled();
    expect(ApiClient.patch).not.toHaveBeenCalled();
    expect(ApiClient.delete).not.toHaveBeenCalled();
  });

  test('a focused label scrolled out of the strip is revealed', async () => {
    const view = render(<CustomerDirectoryScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    const strip = view.container.querySelector('.one-directory-tabs') as HTMLElement;
    mockStripGeometry(strip);
    const suspended = Array.from(strip.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'Suspended',
    ) as HTMLButtonElement;

    fireEvent.focus(suspended);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.instances[0]).toBe(suspended);
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest', inline: 'center' });
  });

  test('a selected label scrolled out of the strip is revealed when the filter changes', async () => {
    const view = render(<CustomerDirectoryScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    const strip = view.container.querySelector('.one-directory-tabs') as HTMLElement;
    mockStripGeometry(strip);
    const closed = Array.from(strip.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'Closed',
    ) as HTMLButtonElement;

    fireEvent.click(closed);
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&status=CLOSED'),
    );
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect(scrollSpy.mock.instances[0]).toBe(closed);
  });

  test('does not scroll when every label is already fully visible (desktop layout untouched)', async () => {
    const view = render(<CustomerDirectoryScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    const strip = view.container.querySelector('.one-directory-tabs') as HTMLElement;
    // Desktop geometry from the measured 1440px run: one wide strip, all labels inside.
    mockRect(strip, { left: 303, right: 1404, top: 100, bottom: 142 });
    const geometry: Record<string, Rect> = {
      'All Customers': { left: 303, right: 405, top: 100, bottom: 142 },
      Active: { left: 429, right: 474, top: 100, bottom: 142 },
      'Pending KYC': { left: 498, right: 591, top: 100, bottom: 142 },
      Suspended: { left: 615, right: 695, top: 100, bottom: 142 },
      Closed: { left: 719, right: 768, top: 100, bottom: 142 },
    };
    for (const b of Array.from(strip.querySelectorAll('button'))) {
      const rect = geometry[(b.textContent || '').trim()];
      if (rect) mockRect(b, rect);
    }
    const suspended = Array.from(strip.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'Suspended',
    ) as HTMLButtonElement;

    fireEvent.focus(suspended);
    fireEvent.click(suspended);
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/internal/customers?page=1&limit=20&status=SUSPENDED'),
    );
    expect(scrollSpy).not.toHaveBeenCalled();
  });
});
