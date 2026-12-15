import { windowState } from '../src/screens/authenticated/commercial-registry-contract';

/*
 * P15: the window state is computed from the effective dates at the loaded instant. It is never
 * derived from the approval, its consumption time, or the stored active flag. The active flag is
 * shown in its own column, so an inactive row keeps its date state and is not relabelled.
 */
const at = Date.parse('2026-12-15T12:00:00Z');
const row = (over: Record<string, unknown>) => ({
  isActive: true,
  effectiveFrom: '2026-12-15T08:00:00.000Z',
  effectiveTo: null,
  ...over,
});

describe('P15 operational window state', () => {
  it('computes the state from dates even when the stored flag is off', () => {
    expect(windowState(row({ isActive: false }), at)).toBe('In window');
    expect(windowState(row({ isActive: false, effectiveFrom: '2026-12-16T00:00:00.000Z' }), at)).toBe(
      'Scheduled',
    );
  });
  it('reports a rule that starts later as Scheduled', () => {
    expect(windowState(row({ effectiveFrom: '2026-12-16T00:00:00.000Z' }), at)).toBe('Scheduled');
  });
  it('reports an open-ended rule inside its window as In window', () => {
    expect(windowState(row({}), at)).toBe('In window');
  });
  it('reports a rule whose end has passed as Ended', () => {
    expect(windowState(row({ effectiveTo: '2026-12-15T11:00:00.000Z' }), at)).toBe('Ended');
  });
  it('never reports an impossible window as in window', () => {
    expect(windowState(row({ effectiveTo: '2026-12-15T07:00:00.000Z' }), at)).toBe(
      'Window unavailable',
    );
  });
});
