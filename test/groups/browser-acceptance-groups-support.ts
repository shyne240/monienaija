/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
/**
 * Shared seed/journey helpers for the Tier 3 browser-acceptance group suites
 * (groups C-H). Seeds are synthetic records in the disposable PostgreSQL
 * database, created through the product's own HTTP API (with a seeded
 * non-SUPER_ADMIN principal holding the real scopes) or, where the governed
 * multi-actor flow cannot be completed by the single seeded principal for a
 * function, through the product services / a direct disposable-DB state
 * transition exactly as test/g01-g02-agent-record-browser.integration.spec.ts
 * seeds its Agent. No grants are made or widened; a missing scope holder
 * FAILS naming the scopes. Evidence never contains passwords, tokens,
 * principal ids or one-time secrets.
 */
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import { AgentApplicationService } from '../../src/agent/agent-application.service';
import { AgentClassService } from '../../src/agent/agent-class.service';
import { AgentLifecycleService } from '../../src/agent/agent-lifecycle.service';
import { AgentStatus } from '../../src/agent/agent.enums';
import { LedgerEntryDirection } from '../../src/ledger/ledger.enums';
import { LedgerService } from '../../src/ledger/ledger.service';
import { WalletService } from '../../src/wallet/wallet.service';
import {
  assertSurface,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';

/** Letters-only unique suffix (customer name validation rejects digits). */
export function alphaSuffix(): string {
  return randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 8)
    .toUpperCase()
    .padEnd(8, 'X');
}

export function digits(seedText: string, length: number): string {
  let out = '';
  for (let i = 0; out.length < length; i += 1) {
    out += String((seedText.charCodeAt(i % seedText.length) + i * 7) % 10);
  }
  return out.slice(0, length);
}

/** Unique synthetic Nigerian mobile in E.164 (+234 + 10 digits). */
export function syntheticPhone(seedText: string): string {
  return `+234803${digits(seedText, 7)}`;
}

/** Principal holding ALL scopes (preference order first); FAIL naming the gap. */
export function pick(
  harness: AcceptanceHarness,
  scopes: string[],
  preference: string[] = [],
): PrincipalFixture {
  const holds = (p: PrincipalFixture) => scopes.every((s) => p.scopes.includes(s));
  const found =
    preference
      .map((role) => harness.principals.find((p) => p.role === role))
      .find((p): p is PrincipalFixture => Boolean(p && holds(p))) ?? harness.principals.find(holds);
  if (!found) {
    throw new Error(
      `No seeded non-SUPER_ADMIN principal holds all of [${scopes.join(', ')}]; ` +
        `saw ${harness.principals.map((p) => `${p.role}:[${scopes.map((s) => `${s}=${p.scopes.includes(s)}`).join(',')}]`).join(' ')}. ` +
        'This is a grant/catalogue finding; acceptance code must not widen grants.',
    );
  }
  return found;
}

/** Principal holding `have` but NOT `lack` (role-refusal journeys). */
export function pickWithout(
  harness: AcceptanceHarness,
  have: string,
  lack: string,
  preference: string[] = [],
): PrincipalFixture {
  const holds = (p: PrincipalFixture) => p.scopes.includes(have) && !p.scopes.includes(lack);
  const found =
    preference
      .map((role) => harness.principals.find((p) => p.role === role))
      .find((p): p is PrincipalFixture => Boolean(p && holds(p))) ?? harness.principals.find(holds);
  if (!found) {
    throw new Error(
      `No seeded non-SUPER_ADMIN principal holds ${have} without ${lack} for the refusal journey`,
    );
  }
  return found;
}

export async function api<T = Record<string, unknown>>(
  harness: AcceptanceHarness,
  principal: PrincipalFixture,
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  body?: Record<string, unknown>,
  expected = 200,
): Promise<T> {
  const req = request(harness.app.getHttpServer())
    [method](`/api/v1${path}`)
    .set('Authorization', `Bearer ${principal.accessToken}`);
  const response = body ? await req.send(body) : await req;
  if (response.status !== expected) {
    throw new Error(
      `${method.toUpperCase()} ${path} as ${principal.role} returned ${response.status}, ` +
        `expected ${expected}: ${JSON.stringify(response.body).slice(0, 400)}`,
    );
  }
  return response.body as T;
}

/** Screenshot + PASS check for one frame at one width (surface asserted first). */
export async function frame(
  harness: AcceptanceHarness,
  page: Page,
  frameId: string,
  width: number,
): Promise<void> {
  await assertSurface(page, width);
  await harness.shot(page, `${frameId}-${width}`);
  harness.checks[`${frameId}-${width}`] = 'PASS';
}

/** Honest NOT-DRIVEN record: never a PASS, reason carried in results JSON. */
export function notDriven(harness: AcceptanceHarness, frameId: string, reason: string): void {
  harness.checks[`${frameId}-390`] = 'NOT-DRIVEN';
  harness.checks[`${frameId}-1440`] = 'NOT-DRIVEN';
  harness.checks[`${frameId}-notDrivenReason`] = reason;
}

export async function expectVisible(page: Page, text: string): Promise<void> {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 30000 });
}

export async function clickButton(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).first().click();
}

export async function openCustomerDirectory(
  harness: AcceptanceHarness,
  page: Page,
  width: number,
): Promise<void> {
  await harness.openView(page, width, 'servicing', 'customers');
  await page.getByPlaceholder('Name, reference or authorized contact').waitFor({ timeout: 30000 });
}

/** Directory search (debounced) -> exactly the synthetic row -> Open Customer 360°. */
export async function openCustomer360(
  harness: AcceptanceHarness,
  page: Page,
  width: number,
  displayName: string,
): Promise<void> {
  await openCustomerDirectory(harness, page, width);
  await page.getByPlaceholder('Name, reference or authorized contact').fill(displayName);
  const row = page.getByRole('row').filter({ has: page.getByText(displayName, { exact: false }) });
  await row.first().waitFor({ timeout: 30000 });
  await page
    .getByRole('button', { name: `Open Customer 360° for ${displayName}`, exact: true })
    .first()
    .click();
  await page.getByText('CUSTOMER 360°', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('heading', { name: displayName }).first().waitFor({ timeout: 30000 });
}

export async function customerTab(page: Page, tabId: string): Promise<void> {
  await page.locator(`#customer-${tabId}-tab`).click();
  await page.waitForFunction(
    (id) => document.getElementById(id)?.getAttribute('aria-selected') === 'true',
    `customer-${tabId}-tab`,
    { timeout: 30000 },
  );
  await page.locator(`#customer-${tabId}-panel`).waitFor({ timeout: 30000 });
}

export interface SeededCustomer {
  id: string;
  reference: string;
  firstName: string;
  lastName: string;
  displayName: string;
  phone: string;
  email: string;
  addressLine: string;
  city: string;
}

/**
 * Seed a customer through the real workforce API exactly as the registration
 * wizard does (POST /customers -> registration-profile -> contact-method ->
 * address). The creator must hold customer.create + customer.view.
 */
export async function seedCustomer(
  harness: AcceptanceHarness,
  creator: PrincipalFixture,
  label: string,
): Promise<SeededCustomer> {
  const suffix = alphaSuffix();
  const firstName = `Synthetic${label}`;
  const lastName = `Customer${suffix}`;
  const displayName = `${firstName} ${lastName}`;
  const phone = syntheticPhone(suffix + label);
  const email = `ba-${suffix.toLowerCase()}-${label.toLowerCase()}@example.invalid`;
  const addressLine = `${digits(suffix, 2)} Acceptance Close`;
  const city = 'Lagos';
  const created = await api(harness, creator, 'post', '/customers', { type: 'INDIVIDUAL' }, 201);
  const id = created.id as string;
  await api(
    harness,
    creator,
    'post',
    `/customers/${id}/registration-profile`,
    { firstName, lastName, dateOfBirth: '1990-01-15', nationality: 'NG' },
    201,
  );
  await api(
    harness,
    creator,
    'post',
    `/customers/${id}/contact-method`,
    { type: 'PHONE', value: phone, phoneCountry: 'NG', isPrimary: true },
    201,
  );
  await api(
    harness,
    creator,
    'post',
    `/customers/${id}/contact-method`,
    { type: 'EMAIL', value: email, isPrimary: false },
    201,
  );
  await api(
    harness,
    creator,
    'post',
    `/customers/${id}/address`,
    {
      type: 'RESIDENTIAL',
      lineOne: addressLine,
      city,
      state: 'Lagos',
      country: 'NG',
      isPrimary: true,
    },
    201,
  );
  const fresh = await api(harness, creator, 'get', `/internal/customers/${id}`);
  return {
    id,
    reference: fresh.reference as string,
    firstName,
    lastName,
    displayName,
    phone,
    email,
    addressLine,
    city,
  };
}

/**
 * Disposable-DB lifecycle state for a seeded customer (activation itself is a
 * governed gate with verified-phone/class prerequisites; the read/suspension
 * journeys need an ACTIVE record, set here as fixture state like g01-g02 sets
 * its decoy SUSPENDED). The UI/API lifecycle writes under test still go
 * through the real endpoints.
 */
export async function setCustomerStatus(
  harness: AcceptanceHarness,
  customerId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'DRAFT',
): Promise<void> {
  await harness.dataSource.query(`UPDATE customers SET status=$1 WHERE id=$2`, [
    status,
    customerId,
  ]);
}

/** Wallet + one CASH_IN ledger journal so Wallets/Activity show real rows. */
export async function seedCustomerWalletActivity(
  harness: AcceptanceHarness,
  customerId: string,
  reference: string,
): Promise<{ walletId: string }> {
  const walletService = harness.app.get(WalletService);
  const ledger = harness.app.get(LedgerService);
  const wallet = await walletService.createWallet({
    customerId,
    currency: 'NGN',
    idempotencyKey: `ba-wallet-${customerId}-${randomUUID()}`,
  });
  const walletLedger: Array<{ ledger_account_id: string }> = await harness.dataSource.query(
    `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
    [wallet.id],
  );
  const assetRows: Array<{ id: string }> = await harness.dataSource.query(
    `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
  );
  if (!assetRows[0]?.id || !walletLedger[0]?.ledger_account_id) {
    throw new Error('Seeded ledger accounts missing for customer wallet activity fixture');
  }
  await ledger.postJournal({
    idempotencyKey: `ba-cashin-${randomUUID()}`,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
    reference,
    description: `Browser acceptance synthetic cash in ${reference}`,
    metadata: { canonicalService: 'CASH_IN', customerId },
    lines: [
      {
        accountId: assetRows[0].id,
        direction: LedgerEntryDirection.DEBIT,
        amountMinor: '54321',
      },
      {
        accountId: walletLedger[0].ledger_account_id,
        direction: LedgerEntryDirection.CREDIT,
        amountMinor: '54321',
      },
    ],
  });
  return { walletId: wallet.id };
}

/**
 * Make the UI-requested registration OTP verifiable with a known synthetic
 * code: the code itself is only ever delivered by SMS (hashed at rest), so in
 * the disposable database the challenge hash is replaced with the hash of a
 * known code using the product's own PBKDF2 parameters
 * (src/customer-registration/customer-registration.constants.ts). The verify
 * call itself still goes through the real endpoint and UI.
 */
export async function pinRegistrationOtp(
  harness: AcceptanceHarness,
  phoneE164: string,
  code: string,
): Promise<void> {
  const salt = randomBytes(16).toString('base64url');
  const hash = pbkdf2Sync(code, Buffer.from(salt, 'base64url'), 100_000, 32, 'sha256').toString(
    'base64url',
  );
  const rows: Array<{ id: string }> = await harness.dataSource.query(
    `UPDATE customer_registration_phone_challenges
        SET code_salt=$1, code_hash=$2, attempt_count=0
      WHERE id = (SELECT id FROM customer_registration_phone_challenges
                   WHERE normalized_phone=$3 AND status='ACTIVE'
                   ORDER BY created_at DESC LIMIT 1)
      RETURNING id`,
    [salt, hash, phoneE164],
  );
  if (!rows[0]?.id) {
    throw new Error(`No ACTIVE registration OTP challenge found for the synthetic phone`);
  }
}

export interface SeededAgent {
  id: string;
  reference: string;
  businessName: string;
  classId: string;
  classCode: string;
  className: string;
  activityReference: string;
}

/**
 * Synthetic Agent exactly as g01-g02 seeds it: class + application (fixture
 * actor) + approved transition in the disposable DB + lifecycle activation +
 * wallet + AGENT_FUNDING journal. `approveInDb=false` leaves the application
 * SUBMITTED for UI review journeys.
 */
export async function seedAgentClass(
  harness: AcceptanceHarness,
  label: string,
): Promise<{ id: string; code: string; name: string; reference: string }> {
  const suffix = alphaSuffix();
  const cls = await harness.app.get(AgentClassService).create({
    reference: `cls-ba-${label.toLowerCase()}-${suffix.toLowerCase()}`,
    code: `BA${label}${suffix}`,
    name: `BA ${label} Synthetic Class ${suffix}`,
    isActive: true,
    applicableServices: [],
    actor: 'browser-acceptance-fixture',
  });
  return { id: cls.id, code: cls.code, name: cls.name, reference: cls.reference };
}

export async function seedAgentApplication(
  harness: AcceptanceHarness,
  classId: string,
  reference: string,
  businessName: string,
  state: 'SUBMITTED' | 'APPROVED',
): Promise<{ id: string }> {
  const applications = harness.app.get(AgentApplicationService);
  const application = await applications.create({
    agentClassId: classId,
    applicantReference: reference,
    businessName,
    contactEmail: `${reference.toLowerCase()}@example.invalid`,
    actor: 'browser-acceptance-fixture',
  });
  await applications.submit(application.id, 'browser-acceptance-fixture');
  if (state === 'APPROVED') {
    await harness.dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
  }
  return { id: application.id };
}

export async function seedActiveAgent(
  harness: AcceptanceHarness,
  label: string,
): Promise<SeededAgent> {
  const suffix = alphaSuffix();
  const cls = await seedAgentClass(harness, label);
  const reference = `BA-${label}-${suffix}`;
  const businessName = `BA ${label} Synthetic Agent ${suffix}`;
  const application = await seedAgentApplication(
    harness,
    cls.id,
    reference,
    businessName,
    'APPROVED',
  );
  const agent = await harness.app
    .get(AgentLifecycleService)
    .activateFromApplication(application.id, 'browser-acceptance-fixture');
  if (agent.status !== AgentStatus.ACTIVE || agent.reference !== reference) {
    throw new Error(`Seeded Agent ${reference} did not activate as expected`);
  }
  const activityReference = `BA-${label}-ACT-${suffix}`;
  const wallet = await harness.app.get(WalletService).createWallet({
    customerId: agent.id,
    currency: 'NGN',
    idempotencyKey: `ba-agent-wallet-${agent.id}-${randomUUID()}`,
  });
  const walletLedger: Array<{ ledger_account_id: string }> = await harness.dataSource.query(
    `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
    [wallet.id],
  );
  const assetRows: Array<{ id: string }> = await harness.dataSource.query(
    `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
  );
  if (!assetRows[0]?.id || !walletLedger[0]?.ledger_account_id) {
    throw new Error('Seeded ledger accounts missing for Agent funding fixture');
  }
  await harness.app.get(LedgerService).postJournal({
    idempotencyKey: `ba-agent-fund-${randomUUID()}`,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
    reference: activityReference,
    description: `Browser acceptance synthetic funding ${suffix}`,
    metadata: { direction: 'FUND', agentId: agent.id },
    lines: [
      {
        accountId: assetRows[0].id,
        direction: LedgerEntryDirection.DEBIT,
        amountMinor: '12345',
      },
      {
        accountId: walletLedger[0].ledger_account_id,
        direction: LedgerEntryDirection.CREDIT,
        amountMinor: '12345',
      },
    ],
  });
  return {
    id: agent.id,
    reference,
    businessName,
    classId: cls.id,
    classCode: cls.code,
    className: cls.name,
    activityReference,
  };
}

/** Directory search -> exactly the synthetic row -> Open Agent (g01-g02 pattern). */
export async function openAgentRecord(
  harness: AcceptanceHarness,
  page: Page,
  width: number,
  agent: SeededAgent,
  status = 'ACTIVE',
): Promise<void> {
  await harness.openView(page, width, 'agents', 'agents');
  await page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption(status);
  await page.getByLabel('Agent business name, reference or ID').fill(agent.businessName);
  await clickButton(page, 'Search agents');
  const row = page
    .getByRole('row')
    .filter({ has: page.getByText(agent.businessName, { exact: true }) });
  await row.getByText(agent.reference, { exact: true }).waitFor({ timeout: 30000 });
  await row.getByRole('button', { name: 'Open Agent', exact: true }).click();
  await page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
  await page
    .getByTestId('agent-record-workspace')
    .getByText(agent.reference, { exact: true })
    .first()
    .waitFor({ timeout: 30000 });
}

export async function agentTab(page: Page, tab: string): Promise<void> {
  await page.getByTestId(`agent-record-tab-${tab}`).click();
  await page.waitForFunction(
    (id) => document.getElementById(id)?.getAttribute('aria-selected') === 'true',
    `agent-record-tab-${tab}`,
    { timeout: 30000 },
  );
}
