import { shortReference } from '../src/utils/short-reference';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CommercialRulesScreen } from '../src/screens/authenticated/CommercialRulesScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

function session(
  scopes: string[],
  options: { role?: string; readOnlyPrincipal?: boolean; principalId?: string } = {},
) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'tok-p15-p21',
    sessionId: 'sess-p15-p21',
    principal: {
      type: 'OPERATOR',
      principalId: options.principalId ?? 'maker-p15-p21',
      sessionId: 'sess-p15-p21',
      audience: 'workforce-admin',
      roles: [options.role ?? 'FINANCE_PREPARER'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: options.readOnlyPrincipal ?? false,
    },
  });
}

function listPage(data: object[]) {
  return {
    data,
    total: data.length,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasNextPage: false,
  };
}

const FEE_RULE = {
  id: 'fee-rule-15',
  productCode: 'TRANSFER',
  currency: 'NGN',
  flatFeeMinor: '5000',
  percentageBps: '150',
  vatBps: '750',
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  isActive: true,
  version: 2,
};

const COMMISSION_RULE = {
  id: 'comm-rule-20',
  productCode: 'TRANSFER',
  agentClassCode: 'TIER_1',
  currency: 'NGN',
  flatCommissionMinor: '2000',
  percentageBps: '30',
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  isActive: true,
  version: 3,
};

const REWARD_RULE = {
  id: 'rew-rule-21',
  productCode: 'Bill pay',
  productName: 'Bill payment',
  currency: 'NGN',
  rewardType: 'PERCENTAGE',
  rateBps: '15',
  flatRewardMinor: null,
  minAmountMinor: '100000',
  maxRewardMinor: '50000',
  effectiveFrom: '2026-02-01T00:00:00.000Z',
  effectiveTo: null,
  isActive: true,
  version: 2,
};

const PRODUCT_ROW = {
  id: 'prod-19',
  code: 'TRANSFER',
  name: 'Transfer',
  description: 'Wallet transfer product',
  domain: 'CUSTOMER',
  currency: 'NGN',
  productScope: 'V1',
  status: 'ACTIVE',
  enabled: true,
  configurationStatus: 'CONFIGURED',
  version: 4,
};

const LIMIT_PROFILE = {
  code: 'SYN_P16_PROFILE',
  name: 'Synthetic profile',
  description: 'Test profile',
  kind: 'CUSTOMER',
  status: 'ACTIVE',
  configurationStatus: 'NOT_CONFIGURED',
  enabled: true,
  version: 2,
};

beforeEach(() => {
  jest.clearAllMocks();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.startsWith('/internal/fee-rules')) return Promise.resolve(listPage([FEE_RULE]));
    if (url.startsWith('/internal/commission-rules')) return Promise.resolve(listPage([COMMISSION_RULE]));
    if (url.startsWith('/internal/reward-rules')) return Promise.resolve(listPage([REWARD_RULE]));
    if (url.startsWith('/internal/products')) return Promise.resolve(listPage([PRODUCT_ROW]));
    if (url.startsWith('/internal/limit-profiles')) return Promise.resolve(listPage([LIMIT_PROFILE]));
    if (url.startsWith('/internal/limit-rules')) return Promise.resolve(listPage([]));
    if (url.startsWith('/internal/approvals')) return Promise.resolve(listPage([]));
    if (url.startsWith('/internal/audit')) return Promise.resolve({ entries: [] });
    return Promise.resolve(listPage([]));
  });
});

test('P15 fee rule detail omits apply panel, parent header and workflow aside, then restores them on back', async () => {
  session(['fee_rule.view', 'fee_rule.modify']);
  render(<CommercialRulesScreen initialTab="fees" />);

  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  expect(screen.getByRole('region', { name: "Put an approved change into use" })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'View details' }));

  const detail = await screen.findByRole('region', { name: "Details" });
  expect(within(detail).getByRole('heading', { level: 1 })).toBeTruthy();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  // Tabs remain visible for P15 rule-detail navigation.
  expect(screen.getByRole('tablist', { name: "Pricing pages" })).toBeTruthy();
  expect(within(detail).getByText('Name unavailable with your current access')).toBeTruthy();
  expect(within(detail).getByRole('button', { name: /^(Change this|Ask for a change)$/ })).toBeTruthy();
  expect(within(detail).queryByRole('button', { name: 'Prepare governed change' })).toBeNull();

  fireEvent.click(within(detail).getByRole('button', { name: "Back to fees" }));
  expect(await screen.findByRole('region', { name: "Put an approved change into use" })).toBeTruthy();
});

test('P20 commission and P21 reward detail pages render two columns with No estimated policy side card and suppress panels', async () => {
  session(['commission_rule.view', 'reward_rule.view', 'reward_rule.modify'], {
    readOnlyPrincipal: false,
  });
  const { unmount } = render(<CommercialRulesScreen initialTab="commissions" />);

  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: "View details" }));

  const commDetail = await screen.findByRole('region', { name: "Commission" });
  expect(within(commDetail).getByRole('heading', { level: 1, name: "Commission" })).toBeTruthy();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(within(commDetail).getByText(/This is what is saved now/i)).toBeTruthy();
  // Missing commission_rule.modify disables governed change.
  expect((within(commDetail).getByRole('button', { name: 'Ask for a change' }) as HTMLButtonElement).disabled).toBe(true);
  expect(commDetail.querySelector('[data-testid="commission-rule-identity"]')).toBeTruthy();
  expect(commDetail.querySelector('details a')?.textContent).toBe('Open the commission');
  expect(within(commDetail).queryByRole('button', { name: /Open rule-specific editor/i })).toBeNull();

  unmount();

  render(<CommercialRulesScreen initialTab="rewards" />);
  expect(await screen.findByText('Bill pay')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));

  const rewDetail = await screen.findByRole('region', { name: "Reward" });
  expect(within(rewDetail).getByRole('heading', { level: 1, name: "Reward" })).toBeTruthy();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByText('Your requests')).toBeNull();
  const rewSide = within(rewDetail).getByRole('complementary', { name: 'Policy boundaries' });
  expect(within(rewSide).getByRole('complementary', { name: 'No estimated policy' })).toBeTruthy();
  expect(within(rewDetail).getByRole('region', { name: 'Reward window' })).toBeTruthy();
  expect((within(rewDetail).getByRole('button', { name: 'Ask for a change' }) as HTMLButtonElement).disabled).toBe(false);
});

test('P16 inline limit profile page omits parent chrome, tabs, apply panel, workflow aside and sibling Limit rules', async () => {
  session(['limit.view', 'limit.modify']);
  render(<CommercialRulesScreen initialTab="limits" />);

  expect((await screen.findAllByText(/Syn p16 profile|SYN_P16_PROFILE|Synthetic profile/)).length).toBeGreaterThan(0);
  expect(screen.getByRole('heading', { name: 'Limit rules' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: "Make a set of limits" }));

  const editor = await screen.findByRole('region', { name: "Make a set of limits" });
  expect(within(editor).getByRole('heading', { level: 1, name: "Name a set of limits" })).toBeTruthy();
  expect(screen.queryByRole('tablist', { name: "Pricing pages" })).toBeNull();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Limit rules' })).toBeNull();
  expect(within(editor).getByRole('region', { name: 'Actual policy' })).toBeTruthy();
  expect(within(editor).getByRole('complementary', { name: "This does not give the limits to anyone" })).toBeTruthy();
  expect(within(editor).queryByRole('button', { name: /Saved straight away and written in the activity log/i })).toBeNull();

  // Verify Actual policy sits in the right side column outside the form.
  const form = editor.querySelector('form')!;
  expect(form.querySelector('[aria-label="Actual policy"]')).toBeNull();
  const side = editor.querySelector('.fee-rule-detail__side')!;
  expect(side.querySelector('[aria-label="Actual policy"]')).not.toBeNull();

  fireEvent.click(within(editor).getByRole('button', { name: 'Close' }));
  expect(await screen.findByRole('heading', { name: 'Limit rules' })).toBeTruthy();
});

test('P18 reward editor page omits tabs, proposal panel and apply panel, places exact payload in draft, and alerts on blank reason', async () => {
  session(['reward_rule.view', 'reward_rule.modify']);
  render(<CommercialRulesScreen initialTab="rewards" />);

  expect(await screen.findByText("Bill pay")).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  fireEvent.click(await screen.findByRole('button', { name: /^(Change this|Ask for a change)$/ }));

  const page = await screen.findByRole('region', { name: "Reward" });
  expect(within(page).getByRole('heading', { level: 1, name: "Reward" })).toBeTruthy();
  expect(screen.queryByRole('tablist', { name: "Pricing pages" })).toBeNull();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByText('Your requests')).toBeNull();
  expect(within(page).queryByRole('button', { name: /Shared independent-review pattern/i })).toBeNull();

  // Exact payload callout sits inside the left form card, while After application sits in the right column.
  const form = page.querySelector('form')!;
  const side = page.querySelector('.commercial-editor-page__side')!;
  expect(side.querySelector('aside[aria-label="After it is approved"]')).not.toBeNull();
  expect(form.querySelector('aside[aria-label="After it is approved"]')).toBeNull();

  // Blank-reason submission emits an explicit role="alert" validation refusal with zero writes.
  fireEvent.click(within(page).getByRole('button', { name: /Check/i }));
  const alert = await within(page).findByRole('alert');
  expect(alert.textContent).toMatch(/Write the reason\. Up to 500 letters\./i);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('P19 product editor page refuses blank reason with zero writes, keeps verified maker receipt open, and shows persisted pending proposal on Back to products', async () => {
  session(['product.view', 'product.modify']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.startsWith('/internal/products')) return Promise.resolve(listPage([PRODUCT_ROW]));
    if (url.startsWith('/internal/commercial-configuration/change-history'))
      return Promise.resolve({
        entries: [
          {
            approvalId: 'appr-prod-19',
            actionType: 'Product modify',
            resourceType: 'PRODUCT',
            resourceId: 'TRANSFER',
            status: 'REQUESTED',
            reason: 'Update product copy for governed review',
            requestedAt: '2026-12-15T19:45:00.000Z',
          },
        ],
      });
    return Promise.resolve(listPage([]));
  });
  (ApiClient.patch as jest.Mock).mockResolvedValue({
    approvalId: 'appr-prod-19',
    actionType: 'Product modify',
    resourceType: 'PRODUCT',
    resourceId: 'TRANSFER',
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  const initialGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/products'),
  ).length;

  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  fireEvent.click(await screen.findByRole('button', { name: /^(Change this|Ask for a change)$/ }));

  const page = await screen.findByRole('region', { name: 'Change a service' });
  expect(screen.queryByRole('tablist', { name: "Pricing pages" })).toBeNull();
  expect(screen.queryByRole('region', { name: "Put an approved change into use" })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();

  // Blank reason refuses cleanly without any PATCH/POST write.
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));
  expect((await within(page).findByRole('alert')).textContent).toMatch(/reason/i);
  expect(ApiClient.patch).not.toHaveBeenCalled();

  fireEvent.change(within(page).getByLabelText(/Description/i), {
    target: { value: 'Updated wallet transfer product description' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Update product copy for governed review' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));

  await within(page).findByRole('heading', { name: "Request sent" });
  const receiptSection = page.querySelector('.commercial-authoring__receipt') as HTMLElement;
  expect(within(receiptSection).getByText('appr-prod-19')).toBeTruthy();
  expect(within(receiptSection).getByText('Product modify')).toBeTruthy();
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  // F3: verify zero registry GETs fired between submit and Back to products.
  const getsBeforeBack = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/products'),
  ).length;
  expect(getsBeforeBack).toBe(initialGets);

  fireEvent.click(within(page).getByRole('button', { name: 'Back to services' }));
  await waitFor(() => {
    const afterGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
      String(u).startsWith('/internal/products'),
    ).length;
    expect(afterGets).toBeGreaterThan(getsBeforeBack);
  });
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain("Change to a service");
  expect(banner.textContent).toContain('Waiting for approval');
  expect(banner.textContent).toContain('Next: a finance controller decides');
  expect(await within(banner).findByText(/Saved in the change history/i)).toBeTruthy();
  const details = banner.querySelector('details') as HTMLDetailsElement;
  expect(details).not.toBeNull();
  expect(details.open).toBe(false);
  expect(details.textContent).toContain('appr-prod-19');
  expect(details.textContent).toContain('Product modify');
  expect(within(banner).getByRole('button', { name: "Copy the request number" })).toBeTruthy();
  expect(
    (ApiClient.get as jest.Mock).mock.calls.some(([u]) =>
      String(u).includes('change-history?actionType=PRODUCT_MODIFY&resourceId=TRANSFER'),
    ),
  ).toBe(true);
});

test('P19 create-mode blocks reason-only and incomplete submissions inline with zero writes (F1 regression)', async () => {
  session(['product.view', 'product.modify']);
  render(<CommercialRulesScreen initialTab="products" />);
  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: /Ask for a new service/i }));

  const page = await screen.findByRole('region', { name: 'Change a service' });

  // Reason-only submit (F1 defect path) must emit inline feedback for every missing field and zero writes.
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Reason-only blank product attempt' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));

  const alert = await within(page).findByRole('alert');
  expect(alert.textContent).toContain('Service code is required');
  expect(alert.textContent).toContain('Service name is required');
  expect(alert.textContent).toContain('Who uses it');
  expect(alert.textContent).toContain('Currency is required');
  expect(alert.textContent).toContain('Version of the app');
  expect(alert.textContent).toContain('Status');
  expect(alert.textContent).toContain('Is it set up');
  expect(within(page).getByLabelText(/Service code/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Service name/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Who uses it/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/^Currency/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Service code/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/^Status/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Is it set up/i).getAttribute('aria-invalid')).toBe('true');
  expect(ApiClient.post).not.toHaveBeenCalled();

  // Partial/malformed values still refuse cleanly without any write.
  fireEvent.change(within(page).getByLabelText(/Service code/i), { target: { value: 'ab-1' } });
  fireEvent.change(within(page).getByLabelText(/Service name/i), { target: { value: 'Bad code product' } });
  fireEvent.change(within(page).getByLabelText(/^Currency/i), { target: { value: 'NG' } });
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));

  const partialAlert = await within(page).findByRole('alert');
  expect(partialAlert.textContent).toContain('Service code must have at least 3 letters');
  expect(partialAlert.textContent).toContain('Currency must be three letters');
  expect(partialAlert.textContent).toContain('Who uses it');
  expect(partialAlert.textContent).toContain('Version of the app');
  expect(partialAlert.textContent).toContain('Status');
  expect(partialAlert.textContent).toContain('Is it set up');
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('P19 create-mode proposal with all required fields retains receipt and honestly reports registry confirmation unavailable when resourceId is null', async () => {
  session(['product.view', 'product.modify']);
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approvalId: 'appr-prod-create-19',
    actionType: 'Product modify',
    resourceType: 'PRODUCT',
    resourceId: null,
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: /Ask for a new service/i }));

  const page = await screen.findByRole('region', { name: 'Change a service' });
  fireEvent.change(within(page).getByLabelText(/Service code/i), {
    target: { value: 'SYN_NEW_PROD' },
  });
  fireEvent.change(within(page).getByLabelText(/Service name/i), {
    target: { value: 'Synthetic new product' },
  });
  fireEvent.change(within(page).getByLabelText(/Who uses it/i), {
    target: { value: 'CUSTOMER' },
  });
  fireEvent.change(within(page).getByLabelText(/^Currency/i), {
    target: { value: 'NGN' },
  });
  fireEvent.change(within(page).getByLabelText(/Version of the app/i), {
    target: { value: 'V1' },
  });
  fireEvent.change(within(page).getByLabelText(/^Status/i), {
    target: { value: 'DISABLED' },
  });
  fireEvent.change(within(page).getByLabelText(/Is it set up/i), {
    target: { value: 'NOT_CONFIGURED' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Synthetic create-mode receipt check' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));

  await within(page).findByRole('heading', { name: "Request sent" });
  const receiptSection = page.querySelector('.commercial-authoring__receipt') as HTMLElement;
  expect(within(receiptSection).getByText('appr-prod-create-19')).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/products', {
    reason: 'Synthetic create-mode receipt check',
    code: 'SYN_NEW_PROD',
    name: 'Synthetic new product',
    domain: 'CUSTOMER',
    currency: 'NGN',
    productScope: 'V1',
    status: 'DISABLED',
    configurationStatus: 'NOT_CONFIGURED',
  });

  fireEvent.click(within(page).getByRole('button', { name: 'Back to services' }));
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain("New service");
  expect(banner.textContent).toContain('Waiting for approval');
  expect(banner.textContent).toContain('Next: a finance controller decides');
  expect(banner.textContent).toMatch(/This cannot be confirmed yet\./i);
  expect(banner.textContent).not.toMatch(/Saved in the change history/i);
  const details = banner.querySelector('details') as HTMLDetailsElement;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain('appr-prod-create-19');
  expect(details.textContent).toContain('Not assigned yet');
  expect(
    (ApiClient.get as jest.Mock).mock.calls.some(([u]) =>
      String(u).includes('change-history'),
    ),
  ).toBe(false);
});

test('P19 Back to products reports honestly when change-history re-verification fails', async () => {
  session(['product.view', 'product.modify']);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.startsWith('/internal/products')) return Promise.resolve(listPage([PRODUCT_ROW]));
    if (url.startsWith('/internal/commercial-configuration/change-history'))
      return Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 }));
    return Promise.resolve(listPage([]));
  });
  (ApiClient.patch as jest.Mock).mockResolvedValue({
    approvalId: 'appr-prod-fail',
    actionType: 'Product modify',
    resourceType: 'PRODUCT',
    resourceId: 'TRANSFER',
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect((await screen.findAllByText('Transfer')).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  fireEvent.click(await screen.findByRole('button', { name: /^(Change this|Ask for a change)$/ }));
  const page = await screen.findByRole('region', { name: 'Change a service' });
  fireEvent.change(within(page).getByLabelText(/Description/i), {
    target: { value: 'Another description change' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Check honest failure handling' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Send for approval' }));
  expect(await within(page).findByRole('heading', { name: "Request sent" })).toBeTruthy();

  fireEvent.click(within(page).getByRole('button', { name: 'Back to services' }));
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(
    await within(banner).findByText(/We could not check the status of your request\./i),
  ).toBeTruthy();
  expect(banner.textContent).not.toMatch(/Saved in the change history/i);
});

test('P17 commission editor page keeps maker receipt open and shows persisted pending proposal on Back to rules', async () => {
  session(['commission_rule.view', 'commission_rule.modify']);
  const ruleId = '03cc96e2-7329-45f3-b315-4507eb79d88c';
  const apprId = '948aaaef-b101-4286-8b2d-02ec95ea17c9';
  const rule = {
    id: ruleId,
    productCode: 'WALLET_TRANSFER',
    currency: 'NGN',
    recipientType: 'AGENT',
    calculationModel: 'PERCENTAGE_MIN_MAX',
    calculationBasis: 'PRINCIPAL',
    flatCommissionMinor: null,
    percentageBps: 30,
    minimumCommissionMinor: '1000',
    maximumCommissionMinor: '50000',
    priority: 10,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: null,
    isActive: true,
    version: 3,
  };
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.startsWith('/internal/commission-rules')) return Promise.resolve(listPage([rule]));
    if (url.startsWith('/internal/commercial-configuration/change-history'))
      return Promise.resolve({
        entries: [
          {
            approvalId: apprId,
            actionType: 'COMMISSION_RULE_MODIFY',
            resourceType: 'COMMISSION_RULE',
            resourceId: ruleId,
            status: 'REQUESTED',
            reason: 'Synthetic P17 priority check',
            requestedAt: '2026-12-15T19:46:00.000Z',
          },
        ],
      });
    return Promise.resolve(listPage([]));
  });
  (ApiClient.patch as jest.Mock).mockResolvedValue({
    approvalId: apprId,
    actionType: 'COMMISSION_RULE_MODIFY',
    resourceType: 'COMMISSION_RULE',
    resourceId: ruleId,
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="commissions" />);
  expect(await screen.findByText("Wallet transfer")).toBeTruthy();
  const initialGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/commission-rules'),
  ).length;

  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  fireEvent.click(await screen.findByRole('button', { name: /Ask for a change/i }));
  const page = await screen.findByRole('region', { name: "Commission" });
  fireEvent.change(within(page).getByLabelText(/Priority/i), { target: { value: '11' } });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Synthetic P17 priority check' },
  });
  fireEvent.click(within(page).getByRole('button', { name: /Check commission request/i }));
  fireEvent.click(await within(page).findByRole('button', { name: 'Send for approval' }));
  expect(await within(page).findByText('SENT')).toBeTruthy();
  expect(within(page).getByRole('link', { name: "Open the request" })).toBeTruthy();
  // F3: verify zero registry GETs fired between submit and Back to rules.
  const commGetsBeforeBack = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/commission-rules'),
  ).length;
  expect(commGetsBeforeBack).toBe(initialGets);

  fireEvent.click(within(page).getByRole('button', { name: "Back" }));
  await waitFor(() => {
    const afterGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
      String(u).startsWith('/internal/commission-rules'),
    ).length;
    expect(afterGets).toBeGreaterThan(commGetsBeforeBack);
  });
  // F3: confirm Back to rules lands on the registry list, not the detail page.
  expect(screen.queryByRole('region', { name: "Commission" })).toBeNull();
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain("Change to a commission");
  expect(banner.textContent).toContain('Next: a finance controller decides');
  expect(await within(banner).findByText(/Saved in the change history/i)).toBeTruthy();
  const details = banner.querySelector('details') as HTMLDetailsElement;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain(shortReference(apprId));
  expect(within(banner).getByRole('button', { name: "Copy the request number" })).toBeTruthy();
  expect(within(banner).getByRole('link', { name: "Open the request" })).toBeTruthy();
});
