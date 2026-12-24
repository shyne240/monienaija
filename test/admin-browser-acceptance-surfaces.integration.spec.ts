/**
 * Tier 1 - Admin Web surface acceptance for the 148 implemented frames.
 * One capture per nav-reachable view x width (390/1440), signed in as a seeded
 * non-SUPER_ADMIN principal discovered by the view's real required scope
 * (navigation-access.ts). A surface capture covers every frame that lives on
 * that view as a *surface* only: S2/S3/S4 frames (seeded record, write /
 * maker-checker journey, simulated provider) still need their Tier 3 journey
 * in admin-browser-acceptance-journeys.integration.spec.ts.draft - PLAN.txt
 * maps each frame honestly. Contextual views (customer360, agentRecord,
 * institutionWorkspace, signedOut, contextual) have no nav item and are
 * excluded here; G01/G02 already drive agentRecord end to end.
 * If no seeded principal holds a view's scope this suite FAILS naming the
 * view/scope: that is a grant/catalogue finding, not a skip. No grants are
 * made or widened here. Evidence: data/validation/browser-acceptance/.
 */
import {
  assertSurface,
  bootAcceptance,
  FRAME_REGISTRY,
  ORIGIN,
  WIDTHS,
  type AcceptanceHarness,
  type FrameEntry,
} from './support/admin-browser-acceptance';

const CONTEXTUAL = new Set([
  'signedOut',
  'contextual',
  'customer360',
  'agentRecord',
  'institutionWorkspace',
]);

interface Surface {
  section: string;
  view: string;
  scope: string;
  frames: FrameEntry[];
}
const SURFACES: Surface[] = [];
for (const frame of FRAME_REGISTRY) {
  if (CONTEXTUAL.has(frame.view)) continue;
  const found = SURFACES.find((s) => s.view === frame.view);
  if (found) found.frames.push(frame);
  else
    SURFACES.push({
      section: frame.section,
      view: frame.view,
      scope: frame.scope,
      frames: [frame],
    });
}

describe('Admin Web browser acceptance - surfaces (real browser, real PostgreSQL)', () => {
  let harness: AcceptanceHarness;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancesurfaces');
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('surfaces', {
        surfaces: SURFACES.map((s) => ({
          view: s.view,
          section: s.section,
          scope: s.scope,
          frames: s.frames.map((f) => f.id),
        })),
        contextualFramesNotCapturedHere: FRAME_REGISTRY.filter((f) => CONTEXTUAL.has(f.view)).map(
          (f) => f.id,
        ),
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`captures every nav-reachable view at ${width}px with a scope-entitled principal`, async () => {
      const failures: string[] = [];
      // One signed-in context per principal role, reused across its views.
      const byRole = new Map<string, Surface[]>();
      for (const surface of SURFACES) {
        const principal = harness.pickByScope(surface.scope);
        if (!principal) {
          failures.push(
            `${surface.view}: no seeded non-SUPER_ADMIN principal holds ${surface.scope} ` +
              `(frames ${surface.frames.map((f) => f.id).join(' ')})`,
          );
          harness.checks[`surface-${surface.view}-${width}`] = 'FAIL';
          continue;
        }
        byRole.set(principal.role, [...(byRole.get(principal.role) ?? []), surface]);
      }
      for (const [role, surfaces] of byRole) {
        const principal = harness.principals.find((p) => p.role === role)!;
        const { context, page } = await harness.signIn(principal, width);
        try {
          for (const surface of surfaces) {
            try {
              await harness.openView(page, width, surface.section, surface.view);
              const facts = await assertSurface(page, width);
              await harness.shot(page, `surface-${surface.view}-${width}`);
              harness.checks[`surface-${surface.view}-${width}`] = 'PASS';
              harness.checks[`surface-${surface.view}-${width}-role`] = role;
              harness.checks[`surface-${surface.view}-${width}-heading`] = facts.heading;
            } catch (error) {
              harness.checks[`surface-${surface.view}-${width}`] = 'FAIL';
              failures.push(`${surface.view} as ${role}: ${(error as Error).message}`);
              await harness
                .shot(page, `surface-${surface.view}-${width}-FAILED`)
                .catch(() => undefined);
            }
          }
        } finally {
          await context.close();
        }
      }
      expect({ origin: ORIGIN, failures }).toEqual({ origin: ORIGIN, failures: [] });
    }, 900000);
  }
});
