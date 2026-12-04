#!/usr/bin/env node
'use strict';

/**
 * Reproduce / verify the customer-class label contradiction in Customer 360.
 *
 * The defect: the "Class of service" card resolves the customer's class through
 * `GET /internal/customers/:id/class` (assignments only), while the registration review resolves it
 * through the activation-readiness projection (assignments, THEN the approved tier default). For a
 * customer whose class comes from a tier default with no explicit assignment, the card says
 * "Unresolved class" and the review a few centimetres below says "STANDARD — Standard (TIER_DEFAULT)".
 *
 * Three subjects are asserted:
 *   tier-default  — ACTIVE, class resolved only from the approved tier default
 *   explicit      — a live assignment row staff created explicitly
 *   none          — no assignment and no usable tier default (genuinely unresolved)
 *
 * Usage:
 *   B02_BASE_URL=http://127.0.0.1:4801 node scripts/class-labels-browser-check.cjs [--repro]
 *   `--repro` records the pre-fix state without asserting agreement.
 */

const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE_URL || process.env.B02_BASE_URL || 'http://127.0.0.1:4801';
const OUT = path.resolve(process.env.CLASS_OUT_DIR || 'docs/integration/evidence/class-labels');
const SHOTS = path.join(OUT, 'shots');
const REPRO = process.argv.includes('--repro');
// Credentials come from the environment only: nothing to strip from a committed script.
const ADMIN = [process.env.CLASS_ADMIN_EMAIL || '', process.env.CLASS_ADMIN_PASSWORD || ''];
if (!ADMIN[0] || !ADMIN[1]) {
  process.stderr.write('CLASS_ADMIN_EMAIL and CLASS_ADMIN_PASSWORD must be supplied\n');
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(OUT, 'fixture.json'), 'utf8'));
  const { chromium } = require('playwright');
  const Chromium = require('@sparticuz/chromium').default;
  const browser = await chromium.launch({
    executablePath: process.env.B02_CHROMIUM || (await Chromium.executablePath()),
    args: Chromium.args,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1500, height: 1200 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error.message).slice(0, 300)));

  const signIn = async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.fill('#admin-login-email', ADMIN[0]);
    await page.fill('#admin-login-password', ADMIN[1]);
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });
  };

  const openCustomer = async (reference) => {
    const item = page.locator('[data-testid="nav-customers"]').first();
    if (!(await item.isVisible().catch(() => false))) {
      const group = page.locator('[data-testid$="section-servicing"]').first();
      if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    }
    await item.click();
    const search = page.getByLabel('Search customers');
    await search.waitFor({ state: 'visible', timeout: 60000 });
    await search.fill(reference);
    await page.getByRole('button', { name: /Open Customer 360°/ }).first().click();
    await page.locator('.cm-profile-heading h1').first().waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1800);
  };

  /** What the two sections actually say, read from the rendered page. */
  const readBothSections = async () => {
    const card = page.locator('article[aria-label="Customer class"]').first();
    const cardText = (await card.innerText()).replace(/\s+/g, ' ').trim();
    // The headline is the first <p> after the card's supporting sentence.
    const headline = await card.evaluate((el) => {
      const ps = Array.from(el.querySelectorAll('p'));
      const body = ps.find((p) => !/independent of KYC tier/i.test(p.textContent || ''));
      return body ? body.textContent.trim() : '';
    });
    const review = page.locator('article.cm-regreview').first();
    const reviewText = (await review.innerText()).replace(/\s+/g, ' ').trim();
    const reviewClass = await review.evaluate((el) => {
      const dts = Array.from(el.querySelectorAll('dt'));
      const dt = dts.find((n) => /^Customer class$/i.test(n.textContent.trim()));
      if (!dt) return null;
      const dd = dt.nextElementSibling;
      return dd ? dd.textContent.replace(/\s+/g, ' ').trim() : null;
    });
    return { cardHeadline: headline, cardText, reviewClass, reviewText };
  };

  await signIn();

  const results = {};
  for (const [key, subject] of Object.entries(fixture.subjects)) {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await openCustomer(subject.reference);
    const first = await readBothSections();
    const shot = await page.screenshot({
      path: path.join(SHOTS, `${key}-before.png`),
      fullPage: true,
    });
    // Reopen the record from the directory: both sections must still agree afterwards.
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await openCustomer(subject.reference);
    const reopened = await readBothSections();
    results[key] = { subject, first, reopened, shot: path.basename(String(shot)) };
    process.stdout.write(
      `\n[${key}] ${subject.reference}\n  card:   ${first.cardHeadline}\n  review: ${first.reviewClass}\n` +
        `  reopened card: ${reopened.cardHeadline} | review: ${reopened.reviewClass}\n`,
    );
  }

  // A switch made on this screen must keep the two sections in agreement, not just load-time.
  // Staff switch the explicit subject and both panels must move together.
  {
    const key = 'explicit';
    const subject = fixture.subjects[key];
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await openCustomer(subject.reference);
    const before = await readBothSections();
    await page.getByLabel(/Target class/).selectOption('BUSINESS');
    await page
      .getByLabel(/Reason/)
      .fill('Synthetic in-place switch to confirm the review refreshes with the card');
    await page.getByRole('button', { name: 'Assign class' }).click();
    await page.waitForTimeout(4000);
    const after = await readBothSections();
    await page.screenshot({ path: path.join(SHOTS, `${key}-after-switch.png`), fullPage: true });
    results.switch = { subject, before, after, shot: `${key}-after-switch.png` };
    process.stdout.write(
      `\n[switch] ${subject.reference}\n  before card: ${before.cardHeadline} | review: ${before.reviewClass}\n` +
        `  after  card: ${after.cardHeadline} | review: ${after.reviewClass}\n`,
    );
  }

  const summary = {
    task: 'Customer class labels — Customer 360 card vs registration review',
    mode: REPRO ? 'REPRO (pre-fix)' : 'VERIFY',
    baseUrl: BASE,
    runner: await page.evaluate(() => navigator.userAgent),
    results,
    consoleErrors,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(OUT, REPRO ? 'repro.json' : 'result.json'),
    JSON.stringify(summary, null, 2),
  );

  if (!REPRO) {
    // Only the three fixture subjects are asserted here; `results.switch` has its own checks below.
    for (const key of Object.keys(fixture.subjects)) {
      const entry = results[key];
      const c = entry.first.cardHeadline;
      const r = entry.first.reviewClass;
      // The card must name the effective class or say there is genuinely none.
      assert(
        !/^Unresolved class$/i.test(c) || /no class/i.test(String(r)),
        `${key}: card says "Unresolved class" while the review reports "${r}"`,
      );
      // Both sections must name the same class code when one exists.
      const code = (entry.subject.expectedClassCode || '').toUpperCase();
      if (code) {
        assert(
          new RegExp(code, 'i').test(c),
          `${key}: card "${c}" must name the effective class ${code}`,
        );
        assert(
          new RegExp(code, 'i').test(String(r)),
          `${key}: review "${r}" must name the effective class ${code}`,
        );
      }
      // A tier default must be labelled as such, and as not an explicit staff assignment.
      if (entry.subject.expectedSource === 'TIER_DEFAULT') {
        assert(
          /tier default/i.test(entry.first.cardText),
          `${key}: card must say the class comes from a tier default`,
        );
        assert(
          /no explicit assignment|not assigned by staff|no staff assignment/i.test(
            entry.first.cardText,
          ),
          `${key}: card must say staff have made no explicit assignment`,
        );
      }
      // Staff must be able to tell whether this record needs them to do anything — and the note
      // must scope that to class assignment, because it says nothing about eligibility.
      if (code) {
        assert(
          /no action needed for class assignment/i.test(entry.first.cardText),
          `${key}: card must scope "no action needed" to class assignment, saw "${entry.first.cardText}"`,
        );
        assert(
          !/action needed/i.test(entry.first.cardText),
          `${key}: card must not ask for action while a class is in force`,
        );
      } else {
        assert(
          /action needed for class assignment/i.test(entry.first.cardText),
          `${key}: card must ask for action on class assignment when no class is in force`,
        );
      }
      // The review's tier-default flag is a statement about the tier default, never an
      // eligibility bar: this record must never be described as ineligible for its class.
      assert(
        !/not eligible/i.test(String(entry.first.reviewClass)),
        `${key}: review must not describe the class as an eligibility failure, saw "${entry.first.reviewClass}"`,
      );
      if (entry.subject.expectedSource === 'TIER_DEFAULT') {
        assert(
          /approved tier default for this tier/i.test(String(entry.first.reviewClass)),
          `${key}: review must say the class is the approved tier default for this tier, saw "${entry.first.reviewClass}"`,
        );
      }
      // Reopening must not change the answer.
      assert(
        entry.reopened.cardHeadline === entry.first.cardHeadline,
        `${key}: card changed on reopen (${entry.first.cardHeadline} -> ${entry.reopened.cardHeadline})`,
      );
      assert(
        entry.reopened.reviewClass === entry.first.reviewClass,
        `${key}: review changed on reopen`,
      );
    }
    // The in-place switch: both sections must name the new class, and the review must not keep
    // reporting the class it had before the operator acted.
    const sw = results.switch;
    assert(
      /BUSINESS/i.test(sw.after.cardHeadline),
      `switch: card must name the new class, saw "${sw.after.cardHeadline}"`,
    );
    assert(
      /BUSINESS/i.test(String(sw.after.reviewClass)),
      `switch: review must follow the card to the new class, saw "${sw.after.reviewClass}"`,
    );
    assert(consoleErrors.length === 0, `no page errors allowed, saw ${consoleErrors.join(' | ')}`);
  }

  process.stdout.write(`\n${REPRO ? 'REPRO CAPTURED' : 'CLASS LABELS VERIFIED'} — ${Object.keys(results).length} subjects\n`);
  await browser.close();
}

main().catch((error) => {
  process.stderr.write(`CLASS LABELS CHECK FAILED\n${error.stack || error.message}\n`);
  process.exit(1);
});
