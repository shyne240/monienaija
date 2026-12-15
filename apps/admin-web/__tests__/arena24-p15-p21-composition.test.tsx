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
  productCode: 'BILL_PAY',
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

  expect(await screen.findByText('TRANSFER')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Apply approved commercial change' })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Configuration workflow' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'View details' }));

  const detail = await screen.findByRole('region', { name: 'Commercial rule details' });
  expect(within(detail).getByRole('heading', { level: 1, name: 'Commercial rule details' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  // Tabs remain visible for P15 rule-detail navigation.
  expect(screen.getByRole('tablist', { name: 'Commercial registries' })).toBeTruthy();
  expect(within(detail).getByRole('region', { name: 'Exact API conversion' })).toBeTruthy();
  expect(within(detail).getByRole('complementary', { name: 'No policy invented' })).toBeTruthy();
  expect(within(detail).getByText('Name unavailable with your current access')).toBeTruthy();
  expect(within(detail).getByRole('button', { name: 'Propose a governed change' })).toBeTruthy();
  expect(within(detail).queryByRole('button', { name: 'Prepare governed change' })).toBeNull();

  fireEvent.click(within(detail).getByRole('button', { name: 'Back to fee rules' }));
  expect(await screen.findByRole('region', { name: 'Apply approved commercial change' })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Configuration workflow' })).toBeTruthy();
});

test('P20 commission and P21 reward detail pages render two columns with No estimated policy side card and suppress panels', async () => {
  session(['commission_rule.view', 'reward_rule.view', 'reward_rule.modify'], {
    readOnlyPrincipal: false,
  });
  const { unmount } = render(<CommercialRulesScreen initialTab="commissions" />);

  expect(await screen.findByText('TRANSFER')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));

  const commDetail = await screen.findByRole('region', { name: 'Commission rule details' });
  expect(within(commDetail).getByRole('heading', { level: 1, name: 'Commission rule details' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  const commSide = within(commDetail).getByRole('complementary', { name: 'Policy boundaries' });
  expect(within(commSide).getByRole('complementary', { name: 'No estimated policy' })).toBeTruthy();
  expect(within(commSide).getByText(/Use recorded configuration only/i)).toBeTruthy();
  // Missing commission_rule.modify disables governed change.
  expect((within(commDetail).getByRole('button', { name: 'Propose a governed change' }) as HTMLButtonElement).disabled).toBe(true);
  expect(commDetail.querySelector('[data-testid="commission-rule-identity"]')).toBeTruthy();
  expect(commDetail.querySelector('details a')?.textContent).toBe('Open saved commission rule');
  expect(within(commDetail).queryByRole('button', { name: /Open rule-specific editor/i })).toBeNull();

  unmount();

  render(<CommercialRulesScreen initialTab="rewards" />);
  expect(await screen.findByText('BILL_PAY')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));

  const rewDetail = await screen.findByRole('region', { name: 'Reward rule details' });
  expect(within(rewDetail).getByRole('heading', { level: 1, name: 'Reward rule details' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByText('Your reward proposals')).toBeNull();
  const rewSide = within(rewDetail).getByRole('complementary', { name: 'Policy boundaries' });
  expect(within(rewSide).getByRole('complementary', { name: 'No estimated policy' })).toBeTruthy();
  expect(within(rewDetail).getByRole('region', { name: 'Reward window' })).toBeTruthy();
  expect((within(rewDetail).getByRole('button', { name: 'Propose a governed change' }) as HTMLButtonElement).disabled).toBe(false);
});

test('P16 inline limit profile page omits parent chrome, tabs, apply panel, workflow aside and sibling Limit rules', async () => {
  session(['limit.view', 'limit.modify']);
  render(<CommercialRulesScreen initialTab="limits" />);

  expect(await screen.findByText('SYN_P16_PROFILE')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Limit rules' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Create limit profile' }));

  const editor = await screen.findByRole('region', { name: 'Create limit profile' });
  expect(within(editor).getByRole('heading', { level: 1, name: 'Configure a limit profile' })).toBeTruthy();
  expect(screen.queryByRole('tablist', { name: 'Commercial registries' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Limit rules' })).toBeNull();
  expect(within(editor).getByRole('region', { name: 'Actual policy' })).toBeTruthy();
  expect(within(editor).getByRole('complementary', { name: 'Separate configuration and assignment' })).toBeTruthy();
  expect(within(editor).queryByRole('button', { name: /Save preview/i })).toBeNull();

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

  expect(await screen.findByText('BILL_PAY')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Propose a governed change' }));

  const page = await screen.findByRole('region', { name: 'Reward rule editor' });
  expect(within(page).getByRole('heading', { level: 1, name: 'Reward rule editor' })).toBeTruthy();
  expect(within(page).getByRole('heading', { level: 2, name: 'Rule-specific draft' })).toBeTruthy();
  expect(screen.queryByRole('tablist', { name: 'Commercial registries' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();
  expect(screen.queryByText('Your reward proposals')).toBeNull();
  expect(within(page).queryByRole('button', { name: /Shared independent-review pattern/i })).toBeNull();

  // Exact payload callout sits inside the left form card, while After application sits in the right column.
  const form = page.querySelector('form')!;
  expect(form.textContent).toContain('Exact payload before approval');
  const side = page.querySelector('.commercial-editor-page__side')!;
  expect(side.querySelector('aside[aria-label="After application"]')).not.toBeNull();
  expect(form.querySelector('aside[aria-label="After application"]')).toBeNull();

  // Blank-reason submission emits an explicit role="alert" validation refusal with zero writes.
  fireEvent.click(within(page).getByRole('button', { name: /Review/i }));
  const alert = await within(page).findByRole('alert');
  expect(alert.textContent).toMatch(/reason of 1–500 characters is required/i);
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
            actionType: 'PRODUCT_MODIFY',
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
    actionType: 'PRODUCT_MODIFY',
    resourceType: 'PRODUCT',
    resourceId: 'TRANSFER',
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect(await screen.findByText('Transfer')).toBeTruthy();
  const initialGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/products'),
  ).length;

  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Propose a governed change' }));

  const page = await screen.findByRole('region', { name: 'Product configuration editor' });
  expect(screen.queryByRole('tablist', { name: 'Commercial registries' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Apply approved commercial change' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Configuration workflow' })).toBeNull();

  // Blank reason refuses cleanly without any PATCH/POST write.
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));
  expect((await within(page).findByRole('alert')).textContent).toMatch(/reason/i);
  expect(ApiClient.patch).not.toHaveBeenCalled();

  fireEvent.change(within(page).getByLabelText(/Description/i), {
    target: { value: 'Updated wallet transfer product description' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Update product copy for governed review' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));

  await within(page).findByRole('heading', { name: 'Proposal recorded' });
  const receiptSection = page.querySelector('.commercial-authoring__receipt') as HTMLElement;
  expect(within(receiptSection).getByText('appr-prod-19')).toBeTruthy();
  expect(within(receiptSection).getByText('PRODUCT_MODIFY')).toBeTruthy();
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  // F3: verify zero registry GETs fired between submit and Back to products.
  const getsBeforeBack = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/products'),
  ).length;
  expect(getsBeforeBack).toBe(initialGets);

  fireEvent.click(within(page).getByRole('button', { name: 'Back to products' }));
  await waitFor(() => {
    const afterGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
      String(u).startsWith('/internal/products'),
    ).length;
    expect(afterGets).toBeGreaterThan(getsBeforeBack);
  });
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain('Product change proposal');
  expect(banner.textContent).toContain('REQUESTED');
  expect(banner.textContent).toContain('Next: an independent Finance Controller');
  expect(await within(banner).findByText(/Confirmed in change history/i)).toBeTruthy();
  const details = banner.querySelector('details') as HTMLDetailsElement;
  expect(details).not.toBeNull();
  expect(details.open).toBe(false);
  expect(details.textContent).toContain('appr-prod-19');
  expect(details.textContent).toContain('PRODUCT_MODIFY');
  expect(within(banner).getByRole('button', { name: 'Copy proposal reference' })).toBeTruthy();
  expect(
    (ApiClient.get as jest.Mock).mock.calls.some(([u]) =>
      String(u).includes('change-history?actionType=PRODUCT_MODIFY&resourceId=TRANSFER'),
    ),
  ).toBe(true);
});

test('P19 create-mode blocks reason-only and incomplete submissions inline with zero writes (F1 regression)', async () => {
  session(['product.view', 'product.modify']);
  render(<CommercialRulesScreen initialTab="products" />);
  expect(await screen.findByText('Transfer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Propose a new product|New product/i }));

  const page = await screen.findByRole('region', { name: 'Product configuration editor' });

  // Reason-only submit (F1 defect path) must emit inline feedback for every missing field and zero writes.
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Reason-only blank product attempt' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));

  const alert = await within(page).findByRole('alert');
  expect(alert.textContent).toContain('Product code is required');
  expect(alert.textContent).toContain('Product name is required');
  expect(alert.textContent).toContain('Domain is required');
  expect(alert.textContent).toContain('Currency is required');
  expect(alert.textContent).toContain('Product scope is required');
  expect(alert.textContent).toContain('Lifecycle status is required');
  expect(alert.textContent).toContain('Configuration status is required');
  expect(within(page).getByLabelText(/Product code/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Product name/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/^Domain/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/^Currency/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Product scope/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Lifecycle status/i).getAttribute('aria-invalid')).toBe('true');
  expect(within(page).getByLabelText(/Configuration status/i).getAttribute('aria-invalid')).toBe('true');
  expect(ApiClient.post).not.toHaveBeenCalled();

  // Partial/malformed values still refuse cleanly without any write.
  fireEvent.change(within(page).getByLabelText(/Product code/i), { target: { value: 'ab-1' } });
  fireEvent.change(within(page).getByLabelText(/Product name/i), { target: { value: 'Bad code product' } });
  fireEvent.change(within(page).getByLabelText(/^Currency/i), { target: { value: 'NG' } });
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));

  const partialAlert = await within(page).findByRole('alert');
  expect(partialAlert.textContent).toContain('Product code must be 3–80 characters');
  expect(partialAlert.textContent).toContain('Currency must be a 3-letter ISO code');
  expect(partialAlert.textContent).toContain('Domain is required');
  expect(partialAlert.textContent).toContain('Product scope is required');
  expect(partialAlert.textContent).toContain('Lifecycle status is required');
  expect(partialAlert.textContent).toContain('Configuration status is required');
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('P19 create-mode proposal with all required fields retains receipt and honestly reports registry confirmation unavailable when resourceId is null', async () => {
  session(['product.view', 'product.modify']);
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approvalId: 'appr-prod-create-19',
    actionType: 'PRODUCT_MODIFY',
    resourceType: 'PRODUCT',
    resourceId: null,
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect(await screen.findByText('Transfer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Propose a new product|New product/i }));

  const page = await screen.findByRole('region', { name: 'Product configuration editor' });
  fireEvent.change(within(page).getByLabelText(/Product code/i), {
    target: { value: 'SYN_NEW_PROD' },
  });
  fireEvent.change(within(page).getByLabelText(/Product name/i), {
    target: { value: 'Synthetic new product' },
  });
  fireEvent.change(within(page).getByLabelText(/^Domain/i), {
    target: { value: 'CUSTOMER' },
  });
  fireEvent.change(within(page).getByLabelText(/^Currency/i), {
    target: { value: 'NGN' },
  });
  fireEvent.change(within(page).getByLabelText(/Product scope/i), {
    target: { value: 'V1' },
  });
  fireEvent.change(within(page).getByLabelText(/Lifecycle status/i), {
    target: { value: 'DISABLED' },
  });
  fireEvent.change(within(page).getByLabelText(/Configuration status/i), {
    target: { value: 'NOT_CONFIGURED' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Synthetic create-mode receipt check' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));

  await within(page).findByRole('heading', { name: 'Proposal recorded' });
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

  fireEvent.click(within(page).getByRole('button', { name: 'Back to products' }));
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain('New product proposal');
  expect(banner.textContent).toContain('REQUESTED');
  expect(banner.textContent).toContain('Next: an independent Finance Controller');
  expect(banner.textContent).toMatch(/Registry confirmation is unavailable/i);
  expect(banner.textContent).not.toMatch(/Confirmed in change history/i);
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
    actionType: 'PRODUCT_MODIFY',
    resourceType: 'PRODUCT',
    resourceId: 'TRANSFER',
    status: 'REQUESTED',
  });

  render(<CommercialRulesScreen initialTab="products" />);
  expect(await screen.findByText('Transfer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Propose a governed change' }));
  const page = await screen.findByRole('region', { name: 'Product configuration editor' });
  fireEvent.change(within(page).getByLabelText(/Description/i), {
    target: { value: 'Another description change' },
  });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Check honest failure handling' },
  });
  fireEvent.click(within(page).getByRole('button', { name: 'Submit for approval' }));
  expect(await within(page).findByRole('heading', { name: 'Proposal recorded' })).toBeTruthy();

  fireEvent.click(within(page).getByRole('button', { name: 'Back to products' }));
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(
    await within(banner).findByText(/could not be re-verified from change history/i),
  ).toBeTruthy();
  expect(banner.textContent).not.toMatch(/Confirmed in change history/i);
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
  expect(await screen.findByText('WALLET_TRANSFER')).toBeTruthy();
  const initialGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/commission-rules'),
  ).length;

  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  fireEvent.click(await screen.findByRole('button', { name: /Propose a governed change/i }));
  const page = await screen.findByRole('region', { name: 'Commission rule editor' });
  fireEvent.change(within(page).getByLabelText(/Priority/i), { target: { value: '11' } });
  fireEvent.change(within(page).getByLabelText(/Reason/i), {
    target: { value: 'Synthetic P17 priority check' },
  });
  fireEvent.click(within(page).getByRole('button', { name: /Review commission proposal/i }));
  fireEvent.click(await within(page).findByRole('button', { name: 'Submit for approval' }));
  expect(await within(page).findByText('MAKER RECEIPT')).toBeTruthy();
  expect(within(page).getByRole('link', { name: 'Open proposal for checker' })).toBeTruthy();
  // F3: verify zero registry GETs fired between submit and Back to rules.
  const commGetsBeforeBack = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
    String(u).startsWith('/internal/commission-rules'),
  ).length;
  expect(commGetsBeforeBack).toBe(initialGets);

  fireEvent.click(within(page).getByRole('button', { name: 'Back to rules' }));
  await waitFor(() => {
    const afterGets = (ApiClient.get as jest.Mock).mock.calls.filter(([u]) =>
      String(u).startsWith('/internal/commission-rules'),
    ).length;
    expect(afterGets).toBeGreaterThan(commGetsBeforeBack);
  });
  // F3: confirm Back to rules lands on the registry list, not the detail page.
  expect(screen.queryByRole('region', { name: 'Commission rule details' })).toBeNull();
  const banner = await screen.findByTestId('last-subpage-proposal');
  expect(banner.textContent).toContain('Commission rule change proposal');
  expect(banner.textContent).toContain('Next: an independent Finance Controller');
  expect(await within(banner).findByText(/Confirmed in change history/i)).toBeTruthy();
  const details = banner.querySelector('details') as HTMLDetailsElement;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain(apprId);
  expect(within(banner).getByRole('button', { name: 'Copy proposal reference' })).toBeTruthy();
  expect(within(banner).getByRole('link', { name: 'Open checker reference' })).toBeTruthy();
});
