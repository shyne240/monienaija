import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { A2WorkforceSessionTokenV1 } from '../../src/authorization/workforce-authentication.types';

/** Exercise the actual Admin Web and API on the CI workforce browser harness. No route mocks. */
export async function checkScheduledPolicyForm(
  session: A2WorkforceSessionTokenV1,
  ids: { verified: string; unverified: string },
) {
  const origin = 'http://127.0.0.1:5173'; // Vite proxies /api/v1 to this suite's app on 3099.
  const out = process.env.KYC_SCHEDULE_OUT || 'data/validation/kyc-scheduled-policy';
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    ],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      // Restore the same database-backed MFA COMPLIANCE session used for the HTTP checks.
      storageState: {
        cookies: [],
        origins: [
          {
            origin,
            localStorage: [
              { name: 'admin_workforce_token', value: session.accessToken },
              { name: 'admin_workforce_session_id', value: session.sessionId },
              { name: 'admin_workforce_principal', value: JSON.stringify(session.principal) },
            ],
          },
        ],
      },
    });
    const page = await context.newPage();
    await page.goto(origin);
    const nav = page.getByTestId('nav-kycQueue');
    await nav.waitFor({ state: 'attached' });
    if (!(await nav.isVisible())) await page.getByTestId('section-compliance').click();
    await nav.click();
    const panel = page.getByRole('region', { name: 'Submit KYC assessment decision' });
    const status = panel.getByRole('combobox', { name: /^Status\b/ });
    const approved = status.locator('option[value=APPROVED]');
    const observations = [];
    for (const kind of ['unverified', 'verified'] as const) {
      const id = ids[kind];
      await page.locator('#compliance-customer-id').fill(id);
      const [response] = await Promise.all([
        page.waitForResponse(`${origin}/api/v1/internal/kyc/review-workspace/customers/${id}`),
        page.getByRole('button', { name: 'Load KYC evidence dossier', exact: true }).click(),
      ]);
      expect(response.status()).toBe(200);
      const dossier = (await response.json()) as {
        customer: { id: string };
        governance: { tierPolicy: { publishedVersion: number; effectiveVersion: number | null } };
      };
      expect(dossier.customer.id).toBe(id);
      const { publishedVersion, effectiveVersion } = dossier.governance.tierPolicy;
      expect([publishedVersion, effectiveVersion]).toEqual([13, 1]);
      const negative = kind === 'unverified';
      const guidance = panel.getByRole('note').filter({
        hasText: negative ? /Verified identity evidence is missing/ : /Eligible tier: LEVEL_1/,
      });
      await guidance.waitFor();
      const approvedDisabled = await approved.evaluate((el) => (el as HTMLOptionElement).disabled);
      expect(approvedDisabled).toBe(negative);
      const url = `${origin}/api/v1/customers/${id}/kyc-assessment`;
      const observed = {
        kind,
        customer: id,
        dossierHttp: response.status(),
        publishedVersion,
        effectiveVersion,
        approvedDisabled,
        guidance: await guidance.innerText(),
      };
      if (negative) {
        await panel.screenshot({ path: join(out, '01-unverified.png') });
        // Try the same authorized POST directly; the UI is not the enforcement boundary.
        const refused = await page.evaluate(
          async ({ url, actor }) => {
            const result = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${localStorage.getItem('admin_workforce_token')}`,
              },
              body: JSON.stringify({ status: 'APPROVED', level: 'LEVEL_1', assessedBy: actor }),
            });
            const { message } = (await result.json()) as { message: string };
            return { postHttp: result.status, message };
          },
          { url, actor: session.principal.principalId },
        );
        expect(refused).toEqual({
          postHttp: 409,
          message: 'Evidence requirements are not satisfied',
        });
        observations.push({ ...observed, ...refused });
      } else {
        await status.selectOption('APPROVED');
        expect(await panel.getByRole('combobox', { name: /^Level\b/ }).inputValue()).toBe(
          'LEVEL_1',
        );
        await panel.screenshot({ path: join(out, '02-verified.png') });
        await panel.getByRole('button', { name: 'Submit Assessment' }).click();
        const [receipt] = await Promise.all([
          page.waitForResponse((res) => res.url() === url && res.request().method() === 'POST'),
          page.getByRole('dialog').getByRole('button', { name: 'Confirm KYC decision' }).click(),
        ]);
        expect(receipt.status()).toBe(201);
        const assessment = (await receipt.json()) as {
          id: string;
          customerId: string;
          status: string;
          level: string;
        };
        expect(assessment).toMatchObject({ customerId: id, status: 'APPROVED', level: 'LEVEL_1' });
        await panel.getByText('KYC assessment submitted.', { exact: true }).waitFor();
        await panel.screenshot({ path: join(out, '03-submitted.png') });
        observations.push({
          ...observed,
          postHttp: receipt.status(),
          assessmentId: assessment.id,
          status: assessment.status,
          level: assessment.level,
        });
      }
    }
    // Whitelist evidence fields: never persist storageState, bearer tokens, or identity documents.
    await writeFile(
      join(out, 'observations.json'),
      JSON.stringify(
        {
          revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
          chromium: browser.version(),
          observations,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    await browser.close();
  }
}
