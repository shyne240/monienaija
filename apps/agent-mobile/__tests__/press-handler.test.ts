/**
 * `toPressHandler` exists so we stop passing promise-returning functions to `onPress`.
 *
 * The point of these tests is not that the wrapper returns void — it is that a rejection cannot
 * vanish. Silencing `no-misused-promises` with `void` or a disable comment would make the linter
 * quiet and leave the bug: an async press handler that rejects with nobody listening. Each test
 * below fails if that regresses.
 */
import { toPressHandler } from '../src/utils/press-handler';

describe('toPressHandler', () => {
  test('returns a function whose return value is undefined, not a promise', () => {
    const wrapped = toPressHandler(async () => {});
    // A promise here is precisely what React Native cannot do anything with.
    expect(wrapped({})).toBeUndefined();
  });

  test('passes the press event through to the handler', () => {
    const seen: unknown[] = [];
    const wrapped = toPressHandler<{ nativeEvent: { pageX: number } }>((event) => {
      seen.push(event);
    });
    wrapped({ nativeEvent: { pageX: 42 } });
    expect(seen).toEqual([{ nativeEvent: { pageX: 42 } }]);
  });

  test('routes an async rejection to the caller-supplied handler', async () => {
    const reported: unknown[] = [];
    const wrapped = toPressHandler(
      async () => {
        throw new Error('server said no');
      },
      (error) => reported.push(error),
    );
    wrapped({});
    // The rejection is observed asynchronously; one microtask turn is enough.
    await Promise.resolve();
    await Promise.resolve();
    expect(reported).toHaveLength(1);
    expect((reported[0] as Error).message).toBe('server said no');
  });

  test('routes a SYNCHRONOUS throw the same way', () => {
    const reported: unknown[] = [];
    const wrapped = toPressHandler(() => {
      throw new Error('threw before any await');
    }, (error) => reported.push(error));
    wrapped({});
    expect(reported).toHaveLength(1);
    expect((reported[0] as Error).message).toBe('threw before any await');
  });

  test('never leaves a rejection unhandled when no reporter is supplied', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const wrapped = toPressHandler(async () => {
      throw new Error('nobody is listening');
    });
    wrapped({});
    await Promise.resolve();
    await Promise.resolve();
    // Falls back to console.error rather than swallowing — loud in development, not silent.
    expect(spy).toHaveBeenCalled();
    expect(String(spy.mock.calls[0]?.[0])).toMatch(/Unhandled rejection in press handler/);
    spy.mockRestore();
  });

  test('a synchronous handler returning undefined does not touch .then', () => {
    // Guards the promise-like detection: a plain void handler must not be treated as a thenable.
    const wrapped = toPressHandler(() => undefined);
    expect(() => wrapped({})).not.toThrow();
  });
});
