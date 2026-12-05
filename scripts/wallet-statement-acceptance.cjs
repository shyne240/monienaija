#!/usr/bin/env node
'use strict';
/*
 * Wallet statement acceptance — real browser, real workforce sign-in, real PostgreSQL, real PDF.
 *
 * It creates a fully migrated disposable PostgreSQL cluster, boots the real AppModule, posts real
 * ledger movements (with exact Lagos-boundary instants), signs in with an actual workforce email and
 * password in Chromium, opens Customer 360 → wallet → statement, previews it, and clicks Download
 * PDF. The downloaded bytes are then parsed with a real PDF parser and reconciled against the
 * ledger, and every page is rendered to a PNG for the pull request.
 *
 *   LD_LIBRARY_PATH=/tmp/al2023/lib \
 *   node scripts/wallet-statement-acceptance.cjs [--browser]
 *
 * The SPA must already be running with ADMIN_WEB_DEV_PROXY_TARGET pointing at API_PORT, exactly as
 * the CSV export acceptance does. Evidence is written to docs/wallet-statement/evidence/ and is
 * synthetic: the customers, wallets and postings are disposable.
 */
require('ts-node/register/transpile-only');
require('reflect-metadata');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const EmbeddedPostgres = require('embedded-postgres').default;
const { DataSource } = require('typeorm');
const request = require('supertest');

const OUT = path.resolve('docs/wallet-statement/evidence');
const BROWSER = process.argv.includes('--browser');
const PORT = Number(process.env.STMT_ACCEPTANCE_PG_PORT || 55443);
const API_PORT = Number(process.env.STMT_ACCEPTANCE_API_PORT || 3097);
const SPA_ORIGIN = process.env.STMT_ACCEPTANCE_SPA_ORIGIN || 'http://127.0.0.1:5173';
/** Rows posted inside the statement period. Enough to force several printed pages. */
const ROWS = 64;
/**
 * Two references that share a long prefix and differ only in the tail. Both are wider than the
 * printed reference column, so a document that shortened references would print two identical cells
 * and staff could not tell the rows apart when a customer disputes one of them.
 */
const LONG_REFERENCES = ['OPS-REFERENCE-SHARED-ALPHA-0001', 'OPS-REFERENCE-SHARED-ALPHA-0002'];
/**
 * Narration lengths the statement has to survive. `LONG_DESCRIPTION` is the worst real row (the
 * service clamps narration at 240 characters); it is far too long for two printed lines, so the
 * document must wrap it to two and ellipsise the second — while `SHORT_DESCRIPTIONS` must come out
 * whole and on one line.
 */
const LONG_DESCRIPTION =
  'Cash deposit via agent POS terminal at Sabon Gari branch, batch 42, operator shift B, ' +
  'reconciliation note attached to the settlement file for the morning run and countersigned by ' +
  'the branch supervisor before close of business';
const SHORT_DESCRIPTIONS = ['POS top-up', 'Transfer', 'Fee'];
/**
 * Rows printed in the October statement: the bulk postings, the two long-reference postings, and the
 * three rows that carry a recorded type other than the bulk cash deposits — the reversed deposit, its
 * reversal and the wallet transfer.
 */
const EXPECTED_ROWS = ROWS + LONG_REFERENCES.length + 3;
/**
 * Phone numbers the statement's "Wallet number" line is proved against.
 *
 * The statement identifies a wallet by the number its owner verified. `WALLET_PHONE` is that number:
 * primary and verified on the owner (Chinedu). The others exist to be *excluded*, and each stands for
 * a real way this could go wrong:
 *
 *  - `WALLET_PHONE_SECONDARY` is also verified and *more recent*, but it is not primary — the primary
 *    number must win, which is the number the customer would recognise;
 *  - `OWNER_UNVERIFIED` is the owner's newest phone, never verified — a clerk's typed claim is not proof;
 *  - `COUNTERPARTY_PHONE` is verified and real, but it belongs to a different customer (the transfer
 *    recipient) — a number from an unrelated contact must never appear on this statement;
 *  - `NO_PHONE_CUSTOMER_PHONE` is the only number the missing-number wallet's owner has, and it is
 *    unverified, so that wallet must print "Wallet number unavailable.".
 *
 * The value the statement used to print in this place — the last four characters of the wallet UUID,
 * `•••• F356` — is asserted absent everywhere.
 */
const WALLET_PHONE = '+2348031234567';
const WALLET_PHONE_SECONDARY = '+2348022220002';
const OWNER_UNVERIFIED = '+2348099990001';
const COUNTERPARTY_PHONE = '+2348077770003';
const NO_PHONE_CUSTOMER_PHONE = '+2348088880004';
/** The masked UUID tail the document must no longer print, and the shape of any such tail. */
const UUID_TAIL_PATTERN = /(?:^|\s)••••\s[0-9A-F]{4}\b/;
const report = [];

function check(name, detail) {
  report.push({ name, result: 'PASS', detail });
  console.log('PASS', name);
}

/**
 * Extracts text and structure from a real PDF with PDF.js.
 *
 * Asserting on the file with a parser is what makes these claims about the document rather than
 * about the code that produced it: the page count, the words on each page, the repeated header and
 * the embedded image are all read back out of the bytes the browser actually saved.
 */
async function parsePdf(filePath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: false }).promise;
  const pages = [];
  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index);
    const content = await page.getTextContent();
    const operators = await page.getOperatorList();
    pages.push({
      text: content.items.map((item) => item.str).join(' '),
      images: operators.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length,
      viewport: page.getViewport({ scale: 1 }),
      items: content.items.map((item) => ({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
      })),
    });
  }
  return { pageCount: doc.numPages, pages, metadata: await doc.getMetadata() };
}

/** Renders every page of a PDF to PNG through Chromium + PDF.js, for visual review. */
async function renderPages(pdfPath, prefix) {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><html><body style="margin:0;background:#e6e6e6">
        <div id="pages"></div>
        <script type="module">
          import * as pdfjs from '/pdf.mjs';
          pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
          const doc = await pdfjs.getDocument({ url: '/doc.pdf' }).promise;
          const host = document.getElementById('pages');
          for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width; canvas.height = viewport.height;
            canvas.style.display = 'block'; canvas.style.margin = '8px';
            host.appendChild(canvas);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          }
          document.title = 'rendered-' + doc.numPages;
        </script></body></html>`);
      return;
    }
    if (req.url === '/doc.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return res.end(fs.readFileSync(pdfPath));
    }
    const name = req.url.replace(/^\//, '');
    for (const candidate of [
      path.join('node_modules/pdfjs-dist/build', name),
      path.join('node_modules/pdfjs-dist/cmaps', name),
    ]) {
      if (fs.existsSync(candidate)) {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        return res.end(fs.readFileSync(candidate));
      }
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const { chromium } = require('playwright');
  const binaryPath =
    process.env.STMT_ACCEPTANCE_CHROMIUM_PATH ||
    (await require('@sparticuz/chromium').default.executablePath());
  const browser = await chromium.launch({ executablePath: binaryPath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => document.title.startsWith('rendered-'), null, {
      timeout: 120_000,
    });
    const canvases = await page.$$('canvas');
    const files = [];
    for (let index = 0; index < canvases.length; index += 1) {
      const file = path.join(OUT, `${prefix}-page-${index + 1}.png`);
      await canvases[index].screenshot({ path: file });
      files.push(path.basename(file));
    }
    return files;
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const cluster = new EmbeddedPostgres({
    databaseDir: `/tmp/wallet-statement-pg-${process.pid}`,
    port: PORT,
    user: 'wallet_statement',
    password: randomUUID(),
    persistent: false,
    onLog: () => {},
    onError: console.error,
  });
  let dataSource;
  let app;
  try {
    await cluster.initialise();
    await cluster.start();
    await cluster.createDatabase('monienaija');
    const cfg = cluster.getPgClient().connectionParameters;

    process.env.NODE_ENV = 'test';
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = String(cfg.port);
    process.env.DB_NAME = 'monienaija';
    process.env.DB_USER = cfg.user;
    process.env.DB_PASSWORD = cfg.password;
    process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
    process.env.PG_TEST_RUN_ID = `stmtacc${Date.now().toString(36).slice(-5)}`;
    process.env.NOTIFICATION_WORKER_ENABLED = 'false';
    process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
    process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';

    const { createIntegrationDataSourceFromScratch } = require('../test/support/pg-harness');
    dataSource = await createIntegrationDataSourceFromScratch('stmtaccept');
    assert.equal(dataSource.options.type, 'postgres');

    const options = dataSource.options;
    const cli = spawnSync(process.execPath, ['scripts/local-dev-seed-11-roles.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DB_HOST: String(options.host),
        DB_PORT: String(options.port),
        DB_NAME: String(options.database),
        DB_USER: String(options.username),
        DB_PASSWORD: String(options.password),
      },
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (cli.status !== 0) throw new Error(`Local role seed failed: ${cli.stderr || cli.status}`);
    check('fully migrated disposable PostgreSQL, 11 real local workforce accounts seeded', {
      accounts: (await dataSource.query('SELECT id FROM local_admin_credentials')).length,
    });

    const { Test } = require('@nestjs/testing');
    const { ValidationPipe } = require('@nestjs/common');
    const { FastifyAdapter } = require('@nestjs/platform-fastify');
    const { AppModule } = require('../src/app.module');
    /*
     * Governed wallet creation runs the real financial-eligibility gate, which fails closed without
     * attested KYC evidence. The approved test seam attests it on this disposable database; nothing
     * about the statement's own authorization is bypassed.
     */
    const {
      createTestEvidenceReader,
      overrideTrustedEvidenceReader,
    } = require('../test/support/kyc-test-evidence-reader');
    const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });
    /*
     * The customer-registration OTP flow is exercised for real below (request, code check, one-time
     * token), so the SMS transport is the platform's own test adapter — the same override the
     * integration suites use. Everything else about the flow is production code: the challenge row,
     * the hashed code, the rate limits, the single-use token and `updateContactMethod`'s write.
     */
    const { NOTIFICATION_PROVIDER_TOKEN } = require('../src/notification/notification.constants');
    const {
      TestNotificationProvider,
    } = require('../src/notification/notification-provider.interface');
    const smsProvider = new TestNotificationProvider();
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
      .useValue(smsProvider);
    const mod = await overrideTrustedEvidenceReader(builder, kycEvidence).compile();
    app = mod.createNestApplication(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    check('real AppModule booted against the migrated database');

    const seedInfo = require('../scripts/local-dev-seed-11-roles.js');
    const api = () => request(app.getHttpServer());
    const login = async (role) => {
      const response = await api()
        .post('/api/v1/internal/a2/workforce/local-admin-sessions')
        .send({ email: seedInfo.emailFor(role), password: seedInfo.passwordFor(role) });
      assert.equal(response.status, 201, `login failed for ${role}`);
      return response.body;
    };
    const ops = await login('OPERATIONS');
    const superAdmin = await login('SUPER_ADMIN');
    check('real email/password sign-in (OPERATIONS, SUPER_ADMIN)', {
      operations: ops.principal.principalId,
    });

    // ── Fixture: one customer, a governed wallet, a real ledger history ─────────────────────────
    /*
     * Institutions, enrolments and wallet attribution go through the platform's own governed
     * maker-checker endpoints (test/support/governed-financial-fixture.ts), so the wallets this
     * script statements are created exactly the way production creates them. Only the ledger
     * postings below are written directly, because there is no product API that posts historical
     * movements in bulk.
     */
    const {
      createGovernedFinancialFixture,
    } = require('../test/support/governed-financial-fixture');
    const fixture = createGovernedFinancialFixture({ app, dataSource, label: 'stmtacc' });
    const own = await fixture.institution('own');
    const other = await fixture.institution('other');

    /*
     * The phone records the "Wallet number" line is decided from. Written through the ordinary
     * `customer_contact_methods` table — the same rows the registration and OTP flows write — because
     * that is the only place a verified phone lives. `verified_at` is set only where the number is
     * genuinely verified; everything else stays NULL, exactly as an unproven number does.
     */
    const addPhone = async (ownerId, value, options = {}) => {
      const { verifiedAt = null, isPrimary = false } = options;
      await dataSource.query(
        `INSERT INTO customer_contact_methods
           (customer_id, type, value, normalized_value, is_primary, verified_at)
         VALUES ($1, 'PHONE', $2, $3, $4, $5)`,
        [ownerId, value, value.replace(/^\+234/, ''), isPrimary, verifiedAt],
      );
    };

    /*
     * Give the REAL local OPERATIONS account an ACTIVE assignment to the "own" institution only, via
     * the platform's own governed `POST /internal/institutions/:id/workforce` endpoint. That is what
     * a production workforce grant is, and it is what makes the cross-institution denial below a
     * real test: this principal holds a genuine, HTTP-issued session and can reach one institution,
     * not an ownerless token that would be refused for an unrelated reason.
     */
    await fixture.grantWorkforceScope(own, ops.principal.principalId);

    const customerId = (
      await dataSource.query(
        `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
         VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
        ['mn-8031234567'],
      )
    )[0].id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name) VALUES ($1,'Chinedu Adeyemi Okafor')`,
      [customerId],
    );
    /*
     * The wallet owner's phones, written before the eligibility fixture runs so that it finds a
     * verified primary number already present and does not invent one. Financial eligibility requires
     * EXACTLY one verified primary phone, which is why the decoys below are deliberately not primary:
     *
     *  - `WALLET_PHONE`           verified, primary               → the only number that may be printed
     *  - `WALLET_PHONE_SECONDARY` verified, NOT primary, newer    → the primary must still win
     *  - `OWNER_UNVERIFIED`       never verified                  → a claim, not proof; never printed
     */
    await addPhone(customerId, WALLET_PHONE, {
      verifiedAt: '2026-09-01T09:00:00.000Z',
      isPrimary: true,
    });
    await addPhone(customerId, WALLET_PHONE_SECONDARY, { verifiedAt: '2026-11-25T09:00:00.000Z' });
    await addPhone(customerId, OWNER_UNVERIFIED);
    await fixture.makeCustomerEligible(customerId, kycEvidence);
    await fixture.enrolCustomer(customerId, own);
    await fixture.enrolCustomer(customerId, other);

    const createWalletFor = async (ownerId, currency, institutionId) => {
      const wallet = await fixture.createWallet(ownerId, currency);
      await fixture.attributeWallet(wallet.walletId, institutionId);
      return { walletId: wallet.walletId, ledgerAccountId: wallet.ledgerAccountId };
    };
    const createWallet = (currency, institutionId) =>
      createWalletFor(customerId, currency, institutionId);

    const ownWallet = { ...(await createWallet('NGN', own)), institutionId: own };
    const otherWallet = { ...(await createWallet('USD', other)), institutionId: other };

    /*
     * A real wallet transfer needs a real destination wallet. `wallet_accounts` is unique on
     * (customer_id, currency), so the destination belongs to a second, otherwise ordinary customer
     * of the same institution. The transfer below is a genuine two-wallet journal plus the
     * `transfers` record that names it — the same shape the transfer product writes.
     */
    const recipientCustomerId = (
      await dataSource.query(
        `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
         VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
        ['mn-8031234568'],
      )
    )[0].id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name) VALUES ($1,'Ada Nwosu')`,
      [recipientCustomerId],
    );
    /*
     * A verified number on a DIFFERENT customer: real, verified, and nothing to do with this wallet.
     * It is the decoy for "did the document read a number from an unrelated contact field?".
     */
    await addPhone(recipientCustomerId, COUNTERPARTY_PHONE, {
      verifiedAt: '2026-09-02T09:00:00.000Z',
      isPrimary: true,
    });
    await fixture.makeCustomerEligible(recipientCustomerId, kycEvidence);
    await fixture.enrolCustomer(recipientCustomerId, own);
    const recipientWallet = {
      ...(await createWalletFor(recipientCustomerId, 'NGN', own)),
      institutionId: own,
    };

    /*
     * The missing-number case needs a wallet the operator may legitimately read, whose owner has no
     * verified number. This customer has one unverified phone and an NGN wallet at the same
     * institution, so "unavailable" is a statement about the record, not about access.
     */
    const noPhoneCustomerId = (
      await dataSource.query(
        `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
         VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
        ['mn-8031234569'],
      )
    )[0].id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name) VALUES ($1,'Bilkisu Sani')`,
      [noPhoneCustomerId],
    );
    await addPhone(noPhoneCustomerId, NO_PHONE_CUSTOMER_PHONE);
    await fixture.makeCustomerEligible(noPhoneCustomerId, kycEvidence);
    await fixture.enrolCustomer(noPhoneCustomerId, own);
    const noPhoneWallet = {
      ...(await createWalletFor(noPhoneCustomerId, 'NGN', own)),
      institutionId: own,
    };
    /*
     * Now the verified number is withdrawn from the record — soft-deleted, the way a removed contact
     * disappears — leaving the unverified number as the only one on file. The wallet still exists and
     * remains readable, so "Wallet number unavailable." is a statement about the record, not about
     * access.
     */
    await dataSource.query(
      `UPDATE customer_contact_methods SET deleted_at = now(), updated_at = now()
        WHERE customer_id = $1 AND verified_at IS NOT NULL`,
      [noPhoneCustomerId],
    );

    const { LedgerService } = require('../src/ledger/ledger.service');
    const { LedgerEntryDirection } = require('../src/ledger/ledger.enums');
    const ledgerService = app.get(LedgerService);

    /** Opens a settlement asset for the institution through the governed endpoint, per currency. */
    const settlementAccounts = new Map();
    const settlementFor = async (institutionId, currency) => {
      const key = `${institutionId}:${currency}`;
      if (!settlementAccounts.has(key)) {
        const accountId = await fixture.openInstitutionSettlementAccount(institutionId, {
          purpose: currency === 'NGN' ? 'SETTLEMENT' : 'CLEARING',
          currency,
          code: `STMT-SETTLE-${currency}-${randomUUID().slice(0, 8).toUpperCase()}`,
          name: `Statement acceptance ${currency} settlement`,
        });
        settlementAccounts.set(key, accountId);
      }
      return settlementAccounts.get(key);
    };

    /**
     * Expected transaction type per reference, in the fixture's own words.
     *
     * The statement is checked against THIS map — what the fixture recorded when it wrote each
     * posting — not against the service that renders it. If the two disagree, the document is
     * wrong: `null` means the fixture recorded no source for that row, so the row must print
     * "Type not recorded." and nothing else.
     */
    const recorded = new Map();
    /** Readable labels this acceptance run expects, written out independently of the product code. */
    const LABELS = {
      CASH_IN: 'Cash deposit',
      CASH_OUT: 'Cash withdrawal',
      WALLET_TRANSFER: 'Wallet transfer',
      REVERSAL: 'Reversal',
      NOT_RECORDED: 'Type not recorded.',
    };

    /**
     * Pins the business facts the ledger is (correctly) immutable about, on a disposable database.
     *
     * `posted_at` cannot be rewritten in production, and a Lagos-midnight boundary cannot be produced
     * by a live posting, so the pin runs under `session_replication_role = replica` — PostgreSQL's
     * documented way to suspend user triggers for one transaction. Nothing about the amounts,
     * directions or lines is touched: those all came from the real posting path.
     */
    const pin = async (journalId, postedAt, reference) => {
      await dataSource.transaction(async (manager) => {
        await manager.query(`SET LOCAL session_replication_role = replica`);
        await manager.query(
          `UPDATE ledger_journals SET posted_at = $2, created_at = $2 WHERE id = $1`,
          [journalId, postedAt],
        );
        if (reference) {
          await manager.query(`UPDATE ledger_journals SET reference = $2 WHERE id = $1`, [
            journalId,
            reference,
          ]);
        }
      });
    };

    /**
     * Posts a real, balanced journal through `LedgerService`, then pins its `posted_at`.
     *
     * `service` is the source the posting operation records in the journal metadata — exactly what
     * the cash product writes (`CASH_IN` / `CASH_OUT`) and exactly what the statement must read.
     * `direction` is which way the money moves for this wallet, and it is deliberately independent
     * of the type: the statement may never read one as the other.
     */
    const post = async (wallet, amountMinor, postedAt, description, reference, options = {}) => {
      const { currency = 'NGN', service, direction = 'IN' } = options;
      const settlement = await settlementFor(wallet.institutionId, currency);
      const walletLine = {
        accountId: wallet.ledgerAccountId,
        amountMinor,
      };
      const settlementLine = { accountId: settlement, amountMinor };
      const journal = await ledgerService.postJournal({
        idempotencyKey: `stmt-accept-${randomUUID()}`,
        currency,
        accountingUnit: 'CUSTOMER_FUNDS',
        reference,
        description,
        metadata: {
          institutionId: wallet.institutionId,
          ...(service ? { canonicalService: service } : {}),
        },
        lines:
          direction === 'IN'
            ? [
                { ...settlementLine, direction: LedgerEntryDirection.DEBIT },
                { ...walletLine, direction: LedgerEntryDirection.CREDIT },
              ]
            : [
                { ...walletLine, direction: LedgerEntryDirection.DEBIT },
                { ...settlementLine, direction: LedgerEntryDirection.CREDIT },
              ],
      });
      await pin(journal.id, postedAt);
      if (service) recorded.set(reference, { code: service, label: LABELS[service] });
      return journal.id;
    };

    const statementBase = `/api/v1/internal/customers/${customerId}/wallets/${ownWallet.walletId}`;
    const period = 'from=2026-10-01&to=2026-10-31';

    // Opening balance before the period, 64 in-period postings, and boundary cases.
    const expectedIn = [];
    const expectedOut = [];
    await post(ownWallet, 125000, '2026-09-29T10:00:00.000000Z', 'Opening funding', 'STMT-OPENING');
    /**
     * The narration here is deliberately unreliable, exactly as it is in production: it is written by
     * whoever posted the entry and it contradicts the recorded source on many rows (a row narrated
     * "Wallet transfer" that recorded a cash deposit, a row narrated "Cash deposit" that recorded a
     * withdrawal). A statement that inferred the type from this text would be wrong on every one of
     * them, which is what makes the mixed statement below a real test.
     */
    for (let index = 1; index <= ROWS; index += 1) {
      const amount = String(20000 + index * 37);
      // Every eighth row is money out (a cash withdrawal); every third is a recorded cash deposit;
      // the rest record no source at all and must print "Type not recorded."
      const out = index % 8 === 0;
      const service = index % 8 === 0 ? 'CASH_OUT' : index % 3 === 0 ? 'CASH_IN' : undefined;
      await post(
        ownWallet,
        amount,
        `2026-10-${String(1 + (index % 28)).padStart(2, '0')}T${String(7 + (index % 12)).padStart(
          2,
          '0',
        )}:${String(index % 60).padStart(2, '0')}:00.000000Z`,
        index % 5 === 0
          ? `${LONG_DESCRIPTION} (row ${index})`
          : index % 7 === 0
            ? SHORT_DESCRIPTIONS[index % SHORT_DESCRIPTIONS.length]
            : index % 4 === 0
              ? 'Wallet transfer to Ada Obi'
              : 'Cash deposit via agent',
        `STMT-IN-${String(index).padStart(3, '0')}`,
        { direction: out ? 'OUT' : 'IN', service },
      );
      (out ? expectedOut : expectedIn).push(BigInt(amount));
    }

    /*
     * A recorded cash deposit, then the platform's own reversal of it. `reverseJournal` inherits the
     * original journal's metadata — including `canonicalService: CASH_IN` — so a statement that read
     * only metadata would print "Cash deposit" on money coming BACK. The reversal is recorded on the
     * journal itself and must win. Its reference is replaced so this disposable fixture can be read
     * row by row; the reversal itself is produced by the real governed reversal path.
     */
    const reversedJournalId = await post(
      ownWallet,
      '15000',
      '2026-10-20T09:00:00.000000Z',
      'Cash deposit reversed by operations',
      'STMT-REVERSED-001',
      { service: 'CASH_IN' },
    );
    expectedIn.push(15000n);
    const reversal = await ledgerService.reverseJournal(
      reversedJournalId,
      `stmt-accept-reversal-${randomUUID()}`,
      'Duplicate cash deposit — reversed by operations',
    );
    await pin(reversal.id, '2026-10-20T09:05:00.000000Z', 'STMT-REVERSAL-001');
    recorded.set('STMT-REVERSAL-001', { code: 'REVERSAL', label: LABELS.REVERSAL });
    expectedOut.push(15000n);

    /*
     * A real wallet transfer: a two-wallet journal plus the `transfers` record that names it. The
     * journal alone carries no type, which is the point — the record is the source.
     */
    const transferJournal = await ledgerService.postJournal({
      idempotencyKey: `stmt-accept-transfer-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      reference: 'STMT-TRANSFER-OUT',
      description: 'Wallet transfer to Ada Nwosu',
      metadata: { institutionId: own },
      lines: [
        {
          accountId: ownWallet.ledgerAccountId,
          direction: LedgerEntryDirection.DEBIT,
          amountMinor: '25000',
        },
        {
          accountId: recipientWallet.ledgerAccountId,
          direction: LedgerEntryDirection.CREDIT,
          amountMinor: '25000',
        },
      ],
    });
    await pin(transferJournal.id, '2026-10-21T10:00:00.000000Z');
    await dataSource.query(
      `INSERT INTO transfers
         (id, source_wallet_id, destination_wallet_id, journal_id, amount_minor, currency, status,
          idempotency_key, request_hash, reference, narration, completed_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 25000, 'NGN', 'COMPLETED', $4, $5, $6, $7, now())`,
      [
        ownWallet.walletId,
        recipientWallet.walletId,
        transferJournal.id,
        `stmt-accept-transfer-${randomUUID()}`,
        `${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`,
        'STMT-TRANSFER-OUT',
        'Wallet transfer to Ada Nwosu',
      ],
    );
    recorded.set('STMT-TRANSFER-OUT', { code: 'WALLET_TRANSFER', label: LABELS.WALLET_TRANSFER });
    expectedOut.push(25000n);

    await post(
      ownWallet,
      '45000',
      '2026-10-16T11:00:00.000000Z',
      'Reference one, shared prefix',
      LONG_REFERENCES[0],
    );
    await post(
      ownWallet,
      '55000',
      '2026-10-16T11:01:00.000000Z',
      'Reference two, shared prefix',
      LONG_REFERENCES[1],
    );
    expectedIn.push(45000n, 55000n);
    /*
     * One microsecond before Lagos 1 October: 2026-09-30T22:59:59.999999Z is 23:59:59.999999 Lagos
     * on 30 September, so it is BEFORE the statement period and belongs to the opening balance.
     */
    await post(
      ownWallet,
      '777',
      '2026-09-30T22:59:59.999999Z',
      'One microsecond before the period',
      'STMT-BEFORE-PERIOD',
    );
    /*
     * Exactly Lagos midnight on 1 November (2026-10-31T23:00:00Z) is the FIRST instant of November:
     * it must appear in the 1 November statement and be absent from October's.
     */
    await post(
      ownWallet,
      '888',
      '2026-10-31T23:00:00.000000Z',
      'Exactly at Lagos midnight',
      'STMT-AT-MIDNIGHT',
    );
    await post(
      otherWallet,
      '5000',
      '2026-10-10T10:00:00.000000Z',
      'Foreign institution wallet',
      'STMT-FOREIGN',
      { currency: 'USD' },
    );
    await dataSource
      .query(
        `INSERT INTO customer_institution_enrolments
         (reference,customer_id,institution_id,status,status_reason,financial_eligibility,
          kyc_reuse_authorized,approval_id,effective_from)
       VALUES ($1,$2,$3,'ACTIVE','acceptance','ELIGIBLE',false,gen_random_uuid(),now())`,
        [`ENR-${randomUUID().slice(0, 8)}`, customerId, other],
      )
      .catch(() => undefined);

    // Opening balance = the September funding plus the microsecond-before-period posting.
    const expectedOpening = 125000n + 777n;
    const september = await api()
      .get(`${statementBase}/statement?from=2026-09-30&to=2026-09-30`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.deepEqual(
      september.body.rows.map((row) => row.reference),
      ['STMT-BEFORE-PERIOD'],
      'the microsecond-before-midnight posting must belong to 30 September (Lagos)',
    );
    check('real ledger fixture: mixed-type history, opening balance, Lagos boundary cases', {
      openingMinor: expectedOpening.toString(),
      inPeriod: EXPECTED_ROWS,
      recordedSources:
        'cash metadata, a transfers row, a governed reversal; the rest record nothing',
      microsecondBeforeBoundary: '30 September Lagos, not 1 October',
    });

    // ── HTTP: the statement reconciles with the ledger ─────────────────────────────────────────
    const preview = await api()
      .get(`${statementBase}/statement?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`);
    if (preview.status !== 200) {
      console.error('PREVIEW FAILED', preview.status, JSON.stringify(preview.body).slice(0, 400));
      console.error(
        'wallet row',
        await dataSource.query(
          `SELECT w.id, w.customer_id::text AS customer_id, w.currency, w.institution_id::text AS institution_id FROM wallet_accounts w WHERE w.id=$1`,
          [ownWallet.walletId],
        ),
      );
      console.error('customer', customerId, 'wallet', ownWallet.walletId);
      console.error(
        'assignments',
        await dataSource.query(
          `SELECT institution_id::text AS i FROM workforce_institution_assignments WHERE principal_id=$1 AND status='ACTIVE'`,
          [ops.principal.principalId],
        ),
      );
    }
    assert.equal(preview.status, 200, JSON.stringify(preview.body).slice(0, 300));
    const expectedCredits = expectedIn.reduce((sum, value) => sum + value, 0n);
    const expectedDebits = expectedOut.reduce((sum, value) => sum + value, 0n);
    assert.equal(preview.body.rows.length, EXPECTED_ROWS);
    assert.equal(preview.body.balances.openingMinor, expectedOpening.toString());
    assert.equal(preview.body.balances.creditsMinor, expectedCredits.toString());
    assert.equal(preview.body.balances.debitsMinor, expectedDebits.toString());
    assert.equal(
      preview.body.balances.closingMinor,
      (expectedOpening + expectedCredits - expectedDebits).toString(),
    );
    // Running balances chain from the opening balance and end at the closing balance, following the
    // signed effect of each row — money out subtracts, exactly as the ledger posted it.
    let running = BigInt(preview.body.balances.openingMinor);
    for (const row of preview.body.rows) running += BigInt(row.signedMinor);
    assert.equal(running.toString(), preview.body.balances.closingMinor);
    // The boundary cases are outside the period; the foreign wallet's row is never in it.
    const refs = preview.body.rows.map((row) => row.reference);
    assert.ok(!refs.includes('STMT-BEFORE-PERIOD'));
    assert.ok(!refs.includes('STMT-AT-MIDNIGHT'));
    assert.ok(!refs.includes('STMT-FOREIGN'));

    const nov = await api()
      .get(`${statementBase}/statement?from=2026-11-01&to=2026-11-01`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.deepEqual(
      nov.body.rows.map((row) => row.reference),
      ['STMT-AT-MIDNIGHT'],
    );
    // The opening balance of 1 November is the closing balance of 31 October: no gap, no double count.
    const lastOctober = await api()
      .get(`${statementBase}/statement?from=2026-10-31&to=2026-10-31`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.equal(nov.body.balances.openingMinor, lastOctober.body.balances.closingMinor);
    check('statement figures reconcile to the ledger and to the Lagos day boundary', {
      opening: preview.body.balances.openingMinor,
      closing: preview.body.balances.closingMinor,
      novemberOpening: nov.body.balances.openingMinor,
    });

    // ── Transaction type: the statement against the fixture's own record ───────────────────────
    const labelCounts = new Map();
    for (const row of preview.body.rows) {
      const expected = recorded.get(row.reference);
      const where = `${row.reference} (${row.direction})`;
      if (expected) {
        assert.equal(row.transactionType, expected.code, `${where}: wrong recorded type code`);
        assert.equal(row.transactionTypeLabel, expected.label, `${where}: wrong type label`);
      } else {
        assert.equal(row.transactionType, null, `${where}: a type was invented`);
        assert.equal(row.transactionTypeLabel, LABELS.NOT_RECORDED, `${where}: wrong fallback`);
      }
      const label = row.transactionTypeLabel;
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    }
    /*
     * Every label the fixture recorded must appear, on exactly the rows that recorded it. A statement
     * that guessed from the narration would put "Wallet transfer" on rows narrated as a transfer even
     * though they recorded a cash deposit, so this count is what separates reading the record from
     * interpreting the prose.
     */
    for (const label of Object.values(LABELS)) {
      const expected =
        label === LABELS.NOT_RECORDED
          ? preview.body.rows.filter((row) => !recorded.has(row.reference)).length
          : preview.body.rows.filter((row) => recorded.get(row.reference)?.label === label).length;
      assert.ok(expected > 0, `the fixture never exercised "${label}"`);
      assert.equal(
        labelCounts.get(label),
        expected,
        `"${label}" appears the wrong number of times`,
      );
    }
    /*
     * Direction is not type. A credit is a cash deposit or an unreported posting; a debit is a
     * withdrawal, a wallet transfer or a reversal. Collapsing them into "credit"/"debit" would pass a
     * naive test and fail the customer.
     */
    const labelsByDirection = (direction) =>
      new Set(
        preview.body.rows
          .filter((row) => row.direction === direction)
          .map((row) => row.transactionTypeLabel),
      );
    assert.deepEqual(
      [...labelsByDirection('CREDIT')].sort(),
      [LABELS.CASH_IN, LABELS.NOT_RECORDED].sort(),
    );
    assert.deepEqual(
      [...labelsByDirection('DEBIT')].sort(),
      [LABELS.CASH_OUT, LABELS.REVERSAL, LABELS.WALLET_TRANSFER].sort(),
    );
    check('transaction type is read from the recorded source, never inferred', {
      labels: Object.fromEntries(labelCounts),
      rows: preview.body.rows.length,
      recordedSources: [
        'cash metadata CASH_IN/CASH_OUT',
        'transfers row',
        'reversal_of_journal_id',
      ],
      narrationDeliberatelyContradictsType: preview.body.rows.filter((row) =>
        /wallet transfer|cash deposit/i.test(row.description ?? ''),
      ).length,
    });

    const pdfResponse = await api()
      .get(`${statementBase}/statement.pdf?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.match(pdfResponse.headers['content-type'], /application\/pdf/);
    assert.match(pdfResponse.headers['content-disposition'], /attachment; filename="[^"]+\.pdf"/);
    assert.equal(pdfResponse.headers['x-statement-rows'], String(EXPECTED_ROWS));
    assert.equal(pdfResponse.headers['x-content-type-options'], 'nosniff');
    const apiPdfPath = path.join(OUT, 'statement-sample.pdf');
    fs.writeFileSync(apiPdfPath, pdfResponse.body);
    const parsed = await parsePdf(apiPdfPath);
    assert.ok(parsed.pageCount > 1, `expected multiple pages, got ${parsed.pageCount}`);
    assert.equal(parsed.pageCount, Number(pdfResponse.headers['x-statement-pages']));
    // A4 portrait.
    for (const page of parsed.pages) {
      assert.ok(Math.abs(page.viewport.width - 595.28) < 1);
      assert.ok(Math.abs(page.viewport.height - 841.89) < 1);
    }
    // Every page: brand header, the table header, and a page number.
    for (const [index, page] of parsed.pages.entries()) {
      assert.match(page.text, /MonieNaija/);
      assert.match(page.text, /Customer wallet statement/);
      assert.match(page.text, /Date \(Lagos\)/);
      assert.match(page.text, new RegExp(`Page ${index + 1} of ${parsed.pageCount}`));
      // The approved brand mark is embedded on each page.
      assert.ok(page.images >= 1, `page ${index + 1} has no embedded brand mark`);
    }
    /*
     * The document prints the ledger's own currency code (`NGN`) rather than a glyph, so a reader
     * can never mistake a symbol-only amount for another currency; the mask bullets prove the
     * embedded Unicode font is really in the file rather than silently substituted.
     */
    const allText = parsed.pages.map((page) => page.text).join(' ');
    assert.match(allText, /NGN/);
    // The ellipsis in a wrapped description proves the embedded Unicode font is really in the file;
    // the mask bullets it used to prove that with are gone, because the masked wallet id is gone.
    assert.match(allText, /…/);
    assert.match(allText, /Chinedu Adeyemi Okafor/);
    assert.match(allText, /2026-10-01 to 2026-10-31/);
    // The closing balance is printed; and no raw UUID leaks into the page text.
    assert.match(allText, /Closing balance/);
    for (const page of parsed.pages)
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(page.text));
    // Every in-period reference is printed exactly once across the whole document.
    for (const reference of [
      'STMT-IN-001',
      'STMT-IN-032',
      `STMT-IN-${String(ROWS).padStart(3, '0')}`,
    ]) {
      const occurrences = allText.split(reference).length - 1;
      assert.equal(occurrences, 1, `${reference} appears ${occurrences} times`);
    }
    assert.ok(!allText.includes('STMT-FOREIGN'));
    // References longer than their column are printed in full — set smaller and wrapped inside the
    // cell — so two references that differ only in their tail cannot print as the same cell.
    const squashed = allText.replace(/\s+/g, '');
    for (const reference of LONG_REFERENCES) {
      const occurrences = squashed.split(reference).length - 1;
      assert.equal(occurrences, 1, `${reference} printed ${occurrences} times`);
    }
    check('long references print in full, so rows that differ only in their tail stay distinct', {
      references: LONG_REFERENCES,
      storedCharacters: LONG_REFERENCES[0].length,
    });

    // ── Wallet number: the wallet's own verified phone, not a masked id ───────────────────────
    /*
     * Both surfaces are read, not just the JSON: the preview response and the parsed PDF text. The
     * number must be the owner's verified primary one, printed in full, and identical in both places —
     * and the numbers that stand for the four ways this goes wrong must be absent from both.
     */
    const walletNumberText = `Wallet number ${WALLET_PHONE}`;
    assert.equal(preview.body.customerName, 'Chinedu Adeyemi Okafor');
    assert.equal(preview.body.walletNumber, WALLET_PHONE);
    assert.equal(preview.body.walletNumberLabel, WALLET_PHONE);
    const previewJson = JSON.stringify(preview.body);
    for (const excluded of [WALLET_PHONE_SECONDARY, OWNER_UNVERIFIED, COUNTERPARTY_PHONE]) {
      assert.ok(
        !previewJson.includes(excluded),
        `the preview carries ${excluded}, which is not this wallet's verified number`,
      );
    }
    assert.ok(!UUID_TAIL_PATTERN.test(previewJson), 'the preview still carries a masked wallet id');

    const squashedAll = allText.replace(/\s+/g, '');
    assert.ok(
      squashedAll.includes(walletNumberText.replace(/\s+/g, '')),
      'the PDF does not print the wallet number line',
    );
    /*
     * Every page identifies the wallet (the header line), and the first page additionally prints it
     * under the account holder's name. Anything else means a page that carries money without saying
     * which wallet it belongs to, or a number printed twice on one page by accident.
     */
    const pageOccurrences = parsed.pages.map(
      (page) =>
        page.text.replace(/\s+/g, '').split(walletNumberText.replace(/\s+/g, '')).length - 1,
    );
    assert.equal(
      pageOccurrences[0],
      2,
      'the first page should print the number twice: header + identity',
    );
    for (const count of pageOccurrences.slice(1)) {
      assert.equal(count, 1, 'each further page should print the number once, in the header');
    }
    for (const excluded of [WALLET_PHONE_SECONDARY, OWNER_UNVERIFIED, COUNTERPARTY_PHONE]) {
      assert.ok(
        !squashedAll.includes(excluded.replace(/\+/g, '')),
        `the PDF prints ${excluded}, which is not this wallet's verified number`,
      );
    }
    for (const page of parsed.pages) {
      assert.ok(
        !page.text.includes('••••'),
        `page ${parsed.pages.indexOf(page) + 1} still masks the wallet id`,
      );
      assert.ok(!UUID_TAIL_PATTERN.test(page.text), 'a masked wallet id is still printed');
    }
    check('the preview and the PDF print the same full verified number for the same wallet', {
      number: WALLET_PHONE,
      printedPerPage: pageOccurrences,
      excluded: [WALLET_PHONE_SECONDARY, OWNER_UNVERIFIED, COUNTERPARTY_PHONE],
      maskedWalletId: 'absent from every page',
    });

    // ── Wallet number missing: an explicit sentence, never a guess ─────────────────────────────
    const noPhoneBase = `/api/v1/internal/customers/${noPhoneCustomerId}/wallets/${noPhoneWallet.walletId}`;
    const noPhonePreview = await api()
      .get(`${noPhoneBase}/statement?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.equal(noPhonePreview.body.customerName, 'Bilkisu Sani');
    assert.equal(noPhonePreview.body.walletNumber, null);
    assert.equal(noPhonePreview.body.walletNumberLabel, 'Wallet number unavailable.');
    const noPhonePdf = await api()
      .get(`${noPhoneBase}/statement.pdf?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    const noPhonePath = path.join(OUT, 'statement-no-phone.pdf');
    fs.writeFileSync(noPhonePath, noPhonePdf.body);
    const noPhoneParsed = await parsePdf(noPhonePath);
    const noPhoneText = noPhoneParsed.pages.map((page) => page.text).join(' ');
    const noPhoneSquashed = noPhoneText.replace(/\s+/g, '');
    assert.ok(
      noPhoneSquashed.includes('Walletnumberunavailable.'),
      'the PDF does not say the wallet number is unavailable',
    );
    assert.ok(
      !noPhoneSquashed.includes(NO_PHONE_CUSTOMER_PHONE.replace(/\+/g, '')),
      'an unverified number was printed as the wallet number',
    );
    assert.ok(
      !noPhoneText.includes('••••'),
      'a masked wallet id was printed instead of the sentence',
    );
    check('a wallet with no verified number says "Wallet number unavailable." in both surfaces', {
      customer: noPhonePreview.body.customerName,
      walletNumber: noPhonePreview.body.walletNumber,
      label: noPhonePreview.body.walletNumberLabel,
      unverifiedNumberPrinted: false,
      pages: noPhoneParsed.pageCount,
    });

    /*
     * The document, page by page: every type label is printed inside the type column (never drifting
     * into the reference or the narration), the column headers sit on the same four x positions on
     * every page — including pages after a break — and each row's type shares a baseline with its own
     * reference. That is the printed equivalent of "the columns stay aligned".
     */
    const TYPE_TEXTS = new Set(Object.values(LABELS));
    const HEADER_EDGES = { 'Date (Lagos)': 45, Reference: 129, Type: 207, Description: 283 };
    const TYPE_BAND = { left: 204, right: 281 };
    const DESC_BAND = { left: 283, right: 366 };
    const PDF_LABEL_COUNTS = new Map();
    const PDF_TYPES = []; // { page, y, label }
    for (const [pageIndex, page] of parsed.pages.entries()) {
      for (const [text, expectedX] of Object.entries(HEADER_EDGES)) {
        const header = page.items.find((item) => item.str === text);
        assert.ok(header, `page ${pageIndex + 1} has no "${text}" header`);
        assert.ok(
          Math.abs(header.x - expectedX) < 0.6,
          `page ${pageIndex + 1}: "${text}" at x=${header.x}, expected ${expectedX}`,
        );
      }
      for (const item of page.items) {
        if (!TYPE_TEXTS.has(item.str)) continue;
        const inTypeColumn = item.x >= TYPE_BAND.left && item.x <= TYPE_BAND.right;
        if (!inTypeColumn) {
          /*
           * A narration can legitimately read exactly like a type label — "Cash deposit via agent"
           * wraps to a first line of "Cash deposit". That line belongs to the description column, and
           * only a label that lands outside BOTH columns would be a layout defect.
           */
          assert.ok(
            item.x >= DESC_BAND.left && item.x <= DESC_BAND.right,
            `"${item.str}" printed at x=${item.x}, outside every column it could belong to`,
          );
          continue;
        }
        PDF_LABEL_COUNTS.set(item.str, (PDF_LABEL_COUNTS.get(item.str) ?? 0) + 1);
        PDF_TYPES.push({ page: pageIndex, y: item.y, label: item.str });
      }
    }
    // Preview and PDF agree, label by label, on a mixed statement.
    for (const label of TYPE_TEXTS) {
      assert.equal(
        PDF_LABEL_COUNTS.get(label) ?? 0,
        labelCounts.get(label) ?? 0,
        `preview says ${labelCounts.get(label) ?? 0} × "${label}", the PDF prints ${
          PDF_LABEL_COUNTS.get(label) ?? 0
        }`,
      );
    }
    assert.equal(PDF_LABEL_COUNTS.get(LABELS.NOT_RECORDED), labelCounts.get(LABELS.NOT_RECORDED));
    check(
      'the PDF prints the recorded type for every row, and "Type not recorded." where none exists',
      {
        labels: Object.fromEntries(PDF_LABEL_COUNTS),
        columnEdges: HEADER_EDGES,
      },
    );

    /*
     * Row-level alignment: for every row whose reference printed on one line, the type printed for
     * that row sits on the same baseline, and in the type column. Wrapped references are excluded
     * because their continuation lines legitimately occupy other baselines.
     */
    let alignedRows = 0;
    const alignmentMisses = [];
    for (const [pageIndex, page] of parsed.pages.entries()) {
      for (const item of page.items) {
        const row = preview.body.rows.find((candidate) => candidate.reference === item.str);
        if (!row) continue;
        /*
         * Baselines, not tops: PDFKit places text by its top edge, so a cell set at a smaller size
         * (a wrapped type, or "Type not recorded.") has a baseline up to ~2pt away from an 8.5pt
         * reference on the same row. The tolerance covers exactly that size difference and nothing
         * more — a type from a neighbouring row is 15pt away.
         */
        const type = PDF_TYPES.find(
          (candidate) =>
            candidate.page === pageIndex &&
            candidate.label === row.transactionTypeLabel &&
            Math.abs(candidate.y - item.y) <= 2.5,
        );
        if (type) alignedRows += 1;
        else alignmentMisses.push(`${row.reference} (page ${pageIndex + 1})`);
      }
    }
    assert.deepEqual(alignmentMisses, [], 'rows whose type did not share their reference baseline');
    assert.ok(alignedRows >= 60, `only ${alignedRows} rows proved row-level alignment`);
    check('every single-line row prints its type on its own baseline, inside the type column', {
      rowsChecked: alignedRows,
    });
    check(
      'a real multi-page A4 PDF: brand mark on every page, repeated header, correct page numbers',
      {
        pages: parsed.pageCount,
        bytes: pdfResponse.body.length,
      },
    );

    // ── Descriptions wrap to two readable lines, and a row never splits across a page ─────────
    /*
     * Read row by row out of the printed document rather than out of the model: find each row by the
     * baseline of its reference, then take the description cells the page actually holds on that
     * baseline and just below it (PDF space: the first line sits on the baseline, the second one
     * 11.2pt lower). What is asserted is the shape of what a reader sees: at most two lines, an
     * ellipsis on the second line only when the narration really was cut, the whole narration when it
     * was not, and never an orphan line stranded at the top of the next page.
     */
    const LINE_HEIGHT = 11.22; // 8.5pt at the 1.32 line-height ratio the document uses
    const squash = (value) => String(value ?? '').replace(/\s+/g, '');
    const descriptionLinesFor = (page, referenceItem) =>
      page.items
        .filter(
          (item) =>
            item.x >= DESC_BAND.left &&
            item.x <= DESC_BAND.right &&
            item.y >= referenceItem.y - (LINE_HEIGHT + 2) &&
            item.y <= referenceItem.y + 3,
        )
        .sort((first, second) => second.y - first.y)
        .map((item) => item.str);
    const referenceItemsOn = (page) =>
      page.items.filter((item) => preview.body.rows.some((row) => row.reference === item.str));

    let rowsWithTwoLines = 0;
    let rowsCutWithEllipsis = 0;
    let rowsCheckedForSplit = 0;
    const splitRows = [];
    /** What the document actually printed for each row's narration, in reading order. */
    const printedDescriptions = new Map();
    for (const [pageIndex, page] of parsed.pages.entries()) {
      const rowItems = referenceItemsOn(page);
      /*
       * The first row of the page is located by its TYPE cell, not its reference: a reference long
       * enough to wrap has no single item to match, while a type label always prints on one line and
       * sits on the row's baseline. A split row would leave a description line ABOVE that baseline.
       */
      const pageTypes = PDF_TYPES.filter((entry) => entry.page === pageIndex);
      const headerItem = page.items.find((item) => item.str === 'Date (Lagos)');
      if (pageTypes.length > 0 && headerItem) {
        const firstRowBaseline = Math.max(...pageTypes.map((entry) => entry.y));
        for (const item of page.items) {
          if (item.x < DESC_BAND.left || item.x > DESC_BAND.right) continue;
          // Between the table header and the first row is exactly where a split row's tail would land.
          if (item.y < headerItem.y && item.y > firstRowBaseline + 3) {
            splitRows.push(`page ${pageIndex + 1}: orphan line "${item.str}"`);
          }
        }
      }
      for (const item of rowItems) {
        const row = preview.body.rows.find((candidate) => candidate.reference === item.str);
        if (!row || !row.description) continue;
        rowsCheckedForSplit += 1;
        const lines = descriptionLinesFor(page, item);
        printedDescriptions.set(row.reference, lines);
        assert.ok(
          lines.length >= 1,
          `${row.reference}: no description printed on page ${pageIndex + 1}`,
        );
        assert.ok(
          lines.length <= 2,
          `${row.reference}: printed ${lines.length} description lines, the document allows two`,
        );
        const printed = squash(lines.join(' '));
        const wanted = squash(row.description);
        const cut = printed.endsWith('…');
        assert.ok(
          wanted.startsWith(cut ? printed.slice(0, -1) : printed),
          `${row.reference}: the printed description is not the start of the stored one`,
        );
        if (cut) {
          assert.equal(lines.length, 2, `${row.reference}: cut after one line with room for two`);
          rowsCutWithEllipsis += 1;
        } else {
          assert.equal(
            printed,
            wanted,
            `${row.reference}: description lost characters without an ellipsis`,
          );
        }
        if (lines.length === 2) rowsWithTwoLines += 1;
      }
    }
    assert.deepEqual(
      splitRows,
      [],
      `a row continued onto another page: ${JSON.stringify(splitRows)}`,
    );
    assert.ok(
      rowsWithTwoLines > 0,
      'no row needed two description lines, so wrapping was not exercised',
    );
    assert.ok(
      rowsCutWithEllipsis > 0,
      'no over-long description was cut, so truncation was not exercised',
    );
    check(
      'descriptions wrap to two lines before truncating, and a row never continues on another page',
      {
        rowsCheckedForSplit,
        rowsWithTwoLines,
        rowsCutWithEllipsis,
        maxLinesPerRow: 2,
      },
    );

    /*
     * The two shapes a narration can take, read out of the document text: a short narration prints
     * whole, and a narration too long for two lines is wrapped to two and then cut with an ellipsis
     * instead of being printed in full or dropped.
     */
    const squashedDocument = squash(allText);
    const shortRows = preview.body.rows.filter((row) =>
      SHORT_DESCRIPTIONS.includes(row.description ?? ''),
    );
    for (const description of SHORT_DESCRIPTIONS) {
      const expected = shortRows.filter((row) => row.description === description).length;
      if (expected === 0) continue;
      assert.equal(
        squashedDocument.split(squash(description)).length - 1,
        expected,
        `"${description}" should print ${expected} times, whole`,
      );
    }
    const longRows = preview.body.rows.filter((row) =>
      (row.description ?? '').startsWith(LONG_DESCRIPTION),
    );
    assert.ok(longRows.length > 1, 'the fixture did not produce several over-long narrations');
    for (const row of longRows) {
      const lines = printedDescriptions.get(row.reference) ?? [];
      assert.equal(
        lines.length,
        2,
        `${row.reference}: an over-long narration must use both of its lines`,
      );
      assert.ok(lines[0].length >= 10, `${row.reference}: the first line is not readable`);
      assert.ok(
        lines[1].endsWith('…'),
        `${row.reference}: the second line of an over-long narration must end in an ellipsis`,
      );
      // The printed text is the head of the stored narration, and it is longer than a single line
      // could hold — that is what two lines bought.
      const printedText = squash(lines.join(' '));
      const storedText = squash(row.description);
      assert.ok(
        storedText.startsWith(printedText.slice(0, -1)),
        `${row.reference}: text from nowhere`,
      );
      assert.ok(
        printedText.length > squash(lines[0]).length + 10,
        `${row.reference}: the second line carries too little of the narration`,
      );
    }
    check(
      'short descriptions print whole and over-long ones wrap to a second line before the cut',
      {
        shortRows: shortRows.length,
        overLongRows: longRows.length,
        longStoredCharacters: LONG_DESCRIPTION.length,
      },
    );

    /*
     * The page break itself: on every page including the last, the bottom-most row must be drawn
     * entirely above the footer band. In PDF space A4 is 841.89pt tall with a 42pt margin and a 42pt
     * footer, so the content area ends at y = 84; the last baseline must sit above it, whether the row
     * used one line or two.
     */
    const breakAudit = [];
    for (const [pageIndex, page] of parsed.pages.entries()) {
      const rowItems = referenceItemsOn(page);
      const bottomMost = rowItems.reduce((lowest, item) => (item.y < lowest.y ? item : lowest));
      const lines = page.items.filter(
        (item) =>
          item.x >= DESC_BAND.left &&
          item.x <= DESC_BAND.right &&
          item.y >= bottomMost.y - (LINE_HEIGHT + 2) &&
          item.y <= bottomMost.y + 3,
      );
      const lastBaseline = Math.min(bottomMost.y, ...lines.map((item) => item.y));
      assert.ok(
        lastBaseline >= 84,
        `page ${pageIndex + 1}: the last row is drawn into the footer (baseline ${lastBaseline})`,
      );
      breakAudit.push({
        page: pageIndex + 1,
        lastRow: bottomMost.str,
        descriptionLines: lines.length,
        lastBaselineFromTop: Math.round(page.viewport.height - lastBaseline),
      });
    }
    check('every page break keeps its last row together and above the footer', {
      pages: breakAudit,
    });

    // ── Foreign institution cannot download, even by direct request ────────────────────────────
    const foreignDenied = await api()
      .get(
        `/api/v1/internal/customers/${customerId}/wallets/${otherWallet.walletId}/statement.pdf?${period}`,
      )
      .set('Authorization', `Bearer ${ops.accessToken}`);
    assert.equal(foreignDenied.status, 404);
    assert.ok(!String(foreignDenied.text || '').includes('%PDF'));
    const foreignPreviewDenied = await api()
      .get(
        `/api/v1/internal/customers/${customerId}/wallets/${otherWallet.walletId}/statement?${period}`,
      )
      .set('Authorization', `Bearer ${ops.accessToken}`);
    assert.equal(foreignPreviewDenied.status, 404);
    // Control: platform-level staff can, so the refusal is about scope not a broken route.
    const platformAllowed = await api()
      .get(
        `/api/v1/internal/customers/${customerId}/wallets/${otherWallet.walletId}/statement.pdf?${period}`,
      )
      .set('Authorization', `Bearer ${superAdmin.accessToken}`);
    assert.equal(platformAllowed.status, 200);
    check(
      'a foreign-institution operator cannot download even by direct request; platform staff can',
      {
        operatorStatus: foreignDenied.status,
        platformStatus: platformAllowed.status,
      },
    );

    // Anonymous and malformed requests.
    await api().get(`${statementBase}/statement.pdf?${period}`).expect(401);
    for (const bad of [
      'from=2026-02-30&to=2026-03-01',
      'from=2026-10-31&to=2026-10-01',
      'from=&to=',
    ]) {
      const response = await api()
        .get(`${statementBase}/statement.pdf?${bad}`)
        .set('Authorization', `Bearer ${ops.accessToken}`);
      assert.equal(response.status, 400);
    }
    check(
      'anonymous requests are refused and malformed periods are rejected before any ledger read',
    );

    // Every attempt is audited.
    const auditRows = await dataSource.query(
      `SELECT actor,new_values FROM audit_events
        WHERE entity_type='CUSTOMER_WALLET_STATEMENT' ORDER BY occurred_at ASC`,
    );
    assert.ok(auditRows.length >= 3);
    assert.ok(
      auditRows.some(
        (row) =>
          row.new_values.outcome === 'REFUSED' && row.new_values.walletId === otherWallet.walletId,
      ),
    );
    assert.ok(
      auditRows.some(
        (row) =>
          row.new_values.outcome === 'SUCCEEDED' &&
          row.new_values.walletId === ownWallet.walletId &&
          row.new_values.from === '2026-10-01' &&
          row.new_values.to === '2026-10-31',
      ),
    );
    check('every attempt is audited: operator, wallet, period, outcome — refusals included', {
      auditRows: auditRows.length,
    });

    // ── Browser: the real button, the real download, the real file ────────────────────────────
    const rendered = await renderPages(apiPdfPath, 'statement');
    check('every page rendered for visual review', { pages: rendered.length });

    if (BROWSER) {
      await app.listen(API_PORT, '0.0.0.0');
      const { chromium } = require('playwright');
      const binaryPath =
        process.env.STMT_ACCEPTANCE_CHROMIUM_PATH ||
        (await require('@sparticuz/chromium').default.executablePath());
      const browser = await chromium.launch({ executablePath: binaryPath, headless: true });
      try {
        const context = await browser.newContext({
          viewport: { width: 1512, height: 982 },
          acceptDownloads: true,
        });
        const page = await context.newPage();
        await page.goto(SPA_ORIGIN);
        await page.getByPlaceholder('Workforce email').fill(seedInfo.emailFor('OPERATIONS'));
        await page.getByPlaceholder('••••••••••••').fill(seedInfo.passwordFor('OPERATIONS'));
        await page.getByRole('button', { name: 'Sign in', exact: false }).click();
        // The desktop navigation rail renders unprefixed test ids (`section-*` / `nav-*`); the
        // mobile drawer is the `mobile-` variant.
        await page.getByTestId('section-servicing').click();
        await page.getByTestId('nav-customers').click();
        /*
         * Search by NAME, not by reference: the directory deliberately excludes phone-derived
         * references (`mn-<digits>`) from search, so a reference search returns nothing by design.
         */
        await page
          .getByPlaceholder('Name, reference or authorized contact')
          .fill('Chinedu Adeyemi');
        // Open the customer through the directory's own accessible action, then the wallet drawer.
        await page
          .getByRole('button', { name: /Open Customer 360° for Chinedu Adeyemi Okafor/ })
          .click();
        await page.getByRole('button', { name: /View NGN wallet details/ }).waitFor();
        await page.getByRole('button', { name: /View NGN wallet details/ }).click();
        await page.getByLabel('From (Lagos)').waitFor();
        await page.getByLabel('From (Lagos)').fill('2026-10-01');
        await page.getByLabel('To (Lagos)').fill('2026-10-31');
        await page.getByRole('button', { name: 'Preview statement' }).click();
        await page.getByText('Ledger-derived balance at generation').waitFor();
        await page.screenshot({ path: path.join(OUT, 'statement-preview.png'), fullPage: true });

        /*
         * The screen the operator sees: a Type column, one type cell per row, and the same labels the
         * API returned. The preview is the document's own projection, so this is also a check that the
         * screen does not hold a second, independently-inferred opinion about the type.
         */
        await page.getByRole('columnheader', { name: 'Type', exact: true }).waitFor();
        const domLabels = await page
          .locator('.cm-statement__table tbody tr td[data-recorded]')
          .evaluateAll((cells) => cells.map((cell) => cell.textContent));
        assert.equal(domLabels.length, preview.body.rows.length);
        const domCounts = new Map();
        for (const label of domLabels) domCounts.set(label, (domCounts.get(label) ?? 0) + 1);
        for (const label of TYPE_TEXTS) {
          assert.equal(
            domCounts.get(label) ?? 0,
            labelCounts.get(label) ?? 0,
            `preview table shows "${label}" a different number of times than the API returned`,
          );
        }
        check('real browser: the preview prints a Type column that matches the API, row for row', {
          rows: domLabels.length,
          labels: Object.fromEntries(domCounts),
        });

        /*
         * The identity block in the real UI: the account holder, and the wallet's verified number
         * under the "Wallet number" label. Read from the rendered DOM rather than from the payload,
         * because a preview that fetched the right data and displayed something else would still be
         * wrong in front of an operator.
         */
        await page.locator('.cm-statement__identity').waitFor();
        const identityCells = await page
          .locator('.cm-statement__identity > div')
          .evaluateAll((rows) =>
            rows.map((row) => ({
              label: (row.querySelector('dt')?.textContent ?? '').trim(),
              value: (row.querySelector('dd')?.textContent ?? '').trim(),
            })),
          );
        const identityByLabel = Object.fromEntries(identityCells.map((c) => [c.label, c.value]));
        assert.equal(identityByLabel['Account holder'], preview.body.customerName);
        assert.equal(identityByLabel['Wallet number'], WALLET_PHONE);
        assert.equal(identityByLabel['Wallet number'], preview.body.walletNumber);
        const previewBodyText = await page.locator('.cm-statement__preview-body').innerText();
        assert.ok(!previewBodyText.includes('••••'), 'the preview still shows a masked wallet id');
        for (const excluded of [WALLET_PHONE_SECONDARY, OWNER_UNVERIFIED, COUNTERPARTY_PHONE]) {
          assert.ok(!previewBodyText.includes(excluded), `the preview shows ${excluded}`);
        }
        await page.locator('.cm-statement__identity').screenshot({
          path: path.join(OUT, 'statement-preview-wallet-number.png'),
        });
        check('real browser: the preview shows the account holder and the wallet number', {
          accountHolder: identityByLabel['Account holder'],
          walletNumber: identityByLabel['Wallet number'],
          maskedWalletId: 'absent from the preview',
        });

        const downloadPromise = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download PDF' }).click();
        const download = await downloadPromise;
        const savedPath = path.join(OUT, 'browser-download.pdf');
        await download.saveAs(savedPath);
        await page.getByText(/Downloaded monienaija-wallet-statement/).waitFor();
        await page.screenshot({ path: path.join(OUT, 'statement-downloaded.png'), fullPage: true });

        assert.match(
          download.suggestedFilename(),
          /^monienaija-wallet-statement-[0-9A-F]{4}-2026-10-01_2026-10-31\.pdf$/,
        );
        const saved = await parsePdf(savedPath);
        assert.equal(saved.pageCount, parsed.pageCount);
        assert.ok(saved.pageCount > 1);
        const savedText = saved.pages.map((p) => p.text).join(' ');
        assert.match(savedText, /Chinedu Adeyemi Okafor/);
        assert.match(savedText, /Closing balance/);
        // The downloaded file carries the same wallet number the screen showed.
        assert.ok(
          savedText.replace(/\s+/g, '').includes(`Walletnumber${WALLET_PHONE}`),
          'the downloaded PDF does not print the wallet number',
        );
        assert.ok(!savedText.includes('••••'), 'the downloaded PDF still masks the wallet id');
        assert.ok(!savedText.includes('STMT-FOREIGN'));
        // The downloaded file carries the same mixed types the screen showed.
        const savedSquashed = savedText.replace(/\s+/g, '');
        for (const label of TYPE_TEXTS) {
          assert.ok(
            savedSquashed.includes(label.replace(/\s+/g, '')),
            `the downloaded PDF does not print "${label}"`,
          );
        }

        // The foreign wallet must not be downloadable from the browser either.
        const blocked = await page.evaluate(async (url) => {
          const token = localStorage.getItem('admin_workforce_token');
          const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
          return { status: response.status, body: (await response.text()).slice(0, 40) };
        }, `${SPA_ORIGIN}/api/v1/internal/customers/${customerId}/wallets/${otherWallet.walletId}/statement.pdf?${period}`);
        assert.equal(blocked.status, 404);
        assert.ok(!blocked.body.includes('%PDF'));
        check(
          'real browser: sign-in, Customer 360 → wallet → statement, multi-page PDF downloaded and reopened',
          {
            suggestedFilename: download.suggestedFilename(),
            pages: saved.pageCount,
            foreignRequestStatus: blocked.status,
          },
        );

        const browserPages = await renderPages(savedPath, 'browser-download');
        check('the downloaded file rendered page by page', { pages: browserPages.length });
      } finally {
        await browser.close();
      }
    }

    /*
     * ── The wallet number is the *current* record, and it belongs to the wallet's owner ─────────
     *
     * Everything above proves the number is the owner's verified primary one. These checks prove the
     * harder claims: that it is read through the wallet's own owner association at render time (no
     * snapshot from wallet creation), that it follows a contact change, that an unproven change makes
     * it unavailable instead of stale, and that every wallet of the same owner resolves the same
     * number while another owner's wallet resolves theirs.
     */
    const { CustomerService } = require('../src/customer/customer.service');
    const customerService = app.get(CustomerService);
    const [ownerPhone] = await dataSource.query(
      `SELECT id::text AS id, value::text AS value
         FROM customer_contact_methods
        WHERE customer_id=$1 AND type='PHONE' AND is_primary=true
          AND verified_at IS NOT NULL AND deleted_at IS NULL`,
      [customerId],
    );
    assert.ok(ownerPhone, 'the fixture lost its verified primary phone');
    assert.equal(ownerPhone.value, WALLET_PHONE);

    /**
     * Downloads a statement and returns its text with all whitespace removed.
     *
     * `saveAs` keeps the file in the evidence folder: the two contact-change states are documents a
     * reviewer should be able to open, not just assertions buried in a JSON file.
     */
    const statementPdfText = async (url, token, saveAs) => {
      const response = await api().get(url).set('Authorization', `Bearer ${token}`).expect(200);
      const file = path.join(OUT, saveAs ?? `statement-${randomUUID().slice(0, 8)}.pdf`);
      fs.writeFileSync(file, response.body);
      const parsedFile = await parsePdf(file);
      if (!saveAs) fs.unlinkSync(file);
      return parsedFile.pages
        .map((page) => page.text)
        .join(' ')
        .replace(/\s+/g, '');
    };

    /*
     * (1) A changed value that nobody has proven yet. `CustomerService.updateContactMethod` is the
     * production write path, and it nulls `verified_at` when a contact's value changes — an old proof
     * does not carry over to a new number. The statement must therefore say unavailable: printing the
     * previous number would be stale, and printing the new one would present an unproven claim as an
     * established fact.
     */
    const UNPROVEN_PHONE = '+2348105550001';
    await customerService.updateContactMethod(customerId, ownerPhone.id, {
      value: UNPROVEN_PHONE,
      phoneCountry: 'NG',
      actor: 'stmt-acceptance',
    });
    const unprovenPreview = await api()
      .get(`${statementBase}/statement?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.equal(unprovenPreview.body.walletNumber, null);
    assert.equal(unprovenPreview.body.walletNumberLabel, 'Wallet number unavailable.');
    const unprovenText = await statementPdfText(
      `${statementBase}/statement.pdf?${period}`,
      ops.accessToken,
      'statement-after-unproven-change.pdf',
    );
    assert.ok(unprovenText.includes('Walletnumberunavailable.'));
    assert.ok(!unprovenText.includes(WALLET_PHONE), 'the stale number is still printed');
    assert.ok(!unprovenText.includes(UNPROVEN_PHONE), 'an unproven number was printed');
    check('a changed but unproven number makes the wallet number unavailable, never stale', {
      previousNumber: WALLET_PHONE,
      newUnprovenNumber: UNPROVEN_PHONE,
      preview: unprovenPreview.body.walletNumberLabel,
      staleNumberPrinted: false,
    });

    /*
     * (2) The same change, verified the way production verifies one: a real OTP challenge through the
     * public registration endpoints, then `updateContactMethod` consumes the one-time token and writes
     * the new value with its own `verified_at`. The statement must print the NEW number, in the
     * preview and in the PDF, with no trace of either earlier number.
     */
    const { requestRealOtp, verifyRealOtp } = require('../test/support/controlled-onboarding');
    const VERIFIED_CHANGE_PHONE = '+2348116660002';
    const onboardingCtx = {
      app,
      dataSource,
      provider: smsProvider,
      customerService,
    };
    const otpCode = await requestRealOtp(onboardingCtx, VERIFIED_CHANGE_PHONE);
    const verificationToken = await verifyRealOtp(onboardingCtx, VERIFIED_CHANGE_PHONE, otpCode);
    await customerService.updateContactMethod(customerId, ownerPhone.id, {
      value: VERIFIED_CHANGE_PHONE,
      phoneCountry: 'NG',
      verificationToken,
      actor: 'stmt-acceptance',
    });
    const verifiedRows = await dataSource.query(
      `SELECT value::text AS value FROM customer_contact_methods
        WHERE customer_id=$1 AND type='PHONE' AND is_primary=true
          AND verified_at IS NOT NULL AND deleted_at IS NULL`,
      [customerId],
    );
    assert.deepEqual(
      verifiedRows.map((row) => row.value),
      [VERIFIED_CHANGE_PHONE],
      'the platform did not record exactly one verified primary phone for the new number',
    );

    const afterChangePreview = await api()
      .get(`${statementBase}/statement?${period}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.equal(afterChangePreview.body.walletNumber, VERIFIED_CHANGE_PHONE);
    assert.equal(afterChangePreview.body.walletNumberLabel, VERIFIED_CHANGE_PHONE);
    assert.equal(afterChangePreview.body.rows.length, EXPECTED_ROWS);
    const afterChangeText = await statementPdfText(
      `${statementBase}/statement.pdf?${period}`,
      ops.accessToken,
      'statement-after-verified-change.pdf',
    );
    assert.ok(
      afterChangeText.includes(`Walletnumber${VERIFIED_CHANGE_PHONE}`),
      'the PDF did not pick up the verified change',
    );
    assert.ok(!afterChangeText.includes(WALLET_PHONE), 'the replaced number is still printed');
    assert.ok(!afterChangeText.includes(UNPROVEN_PHONE), 'the unproven number is still printed');
    check(
      'after a verified contact change the preview and the PDF print the new number, not a snapshot',
      {
        previousNumber: WALLET_PHONE,
        verifiedChange: VERIFIED_CHANGE_PHONE,
        otpChallenge: 'real request + real code check + single-use token',
        rowsUnchanged: afterChangePreview.body.rows.length,
        previousNumberPrinted: false,
      },
    );

    /*
     * (3) Multiple wallets. `wallet_accounts` is unique on (customer_id, currency), so one owner can
     * hold several wallets; the number is the owner's, so every wallet of that owner must resolve the
     * same one — and a different owner's wallet must resolve its own. The USD wallet belongs to
     * another institution, which is why platform staff read it while the operator cannot (proved
     * above), so this check also shows the number is not a function of the institution.
     */
    const usdStatementBase = `/api/v1/internal/customers/${customerId}/wallets/${otherWallet.walletId}`;
    const usdPreview = await api()
      .get(`${usdStatementBase}/statement?${period}`)
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .expect(200);
    assert.equal(usdPreview.body.walletNumber, VERIFIED_CHANGE_PHONE);
    const usdText = await statementPdfText(
      `${usdStatementBase}/statement.pdf?${period}`,
      superAdmin.accessToken,
    );
    assert.ok(usdText.includes(`Walletnumber${VERIFIED_CHANGE_PHONE}`));

    const counterpartyPreview = await api()
      .get(
        `/api/v1/internal/customers/${recipientCustomerId}/wallets/${recipientWallet.walletId}/statement?${period}`,
      )
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    assert.equal(counterpartyPreview.body.customerName, 'Ada Nwosu');
    assert.equal(counterpartyPreview.body.walletNumber, COUNTERPARTY_PHONE);
    assert.notEqual(counterpartyPreview.body.walletNumber, VERIFIED_CHANGE_PHONE);
    check('every wallet of one owner resolves the same number; another owner resolves theirs', {
      sameCustomerWallets: {
        NGN: afterChangePreview.body.walletNumber,
        USD: usdPreview.body.walletNumber,
      },
      otherCustomerWallet: counterpartyPreview.body.walletNumber,
      institutionsDiffer: 'NGN in this institution, USD in another; platform staff read both',
    });

    fs.writeFileSync(
      path.join(OUT, 'acceptance.json'),
      `${JSON.stringify(
        {
          date: new Date().toISOString(),
          commit: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
          scope:
            'Fully migrated disposable PostgreSQL, real AppModule, real workforce email/password sign-in, real Chromium download. Synthetic customers and postings; not a production record.',
          browser: BROWSER,
          statement: {
            pages: parsed.pageCount,
            rows: EXPECTED_ROWS,
            openingMinor: preview.body.balances.openingMinor,
            closingMinor: preview.body.balances.closingMinor,
            file: 'statement-sample.pdf',
          },
          checks: report,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`\n${report.length} checks passed. Evidence: ${OUT}`);
  } finally {
    if (app) await app.close().catch(() => undefined);
    if (dataSource && dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
    await cluster.stop().catch(() => undefined);
  }
})().catch((error) => {
  console.error('WALLET STATEMENT ACCEPTANCE FAILED:', error);
  process.exit(1);
});
