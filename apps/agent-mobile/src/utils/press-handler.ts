/**
 * Handlers passed to `onPress` must return `void`, but most of what we press starts async work.
 *
 * The naive fixes are both wrong:
 *   - `onPress={() => void handleSubmit()}` silences the linter and throws away the rejection, so a
 *     failure inside the handler becomes an unhandled promise rejection with no user-visible effect.
 *   - leaving it as-is means React Native calls an async function whose rejection nobody observes.
 *
 * `toPressHandler` keeps the intent explicit: it adapts an async handler to a `void`-returning one and
 * gives every rejection somewhere to go. Callers that already handle their own errors pass nothing;
 * anything that escapes is reported rather than swallowed.
 *
 * Synchronous throws are caught too — an async function that throws before its first `await` still
 * returns a rejected promise, so one `catch` covers both paths.
 */
export type PressHandler<E = unknown> = (event: E) => void;

export function toPressHandler<E = unknown>(
  handler: (event: E) => Promise<void> | void,
  onRejection?: (error: unknown) => void,
): PressHandler<E> {
  return (event: E) => {
    const report =
      onRejection ??
      ((error: unknown) => {
        // Last resort. Never silent: an escaping rejection in a press handler is a defect we want
        // to see in the console during development, not a stack trace lost to the promise queue.
        console.error('Unhandled rejection in press handler:', error);
      });
    try {
      const result = handler(event);
      // Only promise-like results need observing; a plain void handler is already done.
      if (result && typeof result.then === 'function') {
        // `void` is correct HERE: the promise is not being discarded, its rejection is observed
        // immediately by `.catch(report)`. Awaiting would just delay returning to React Native.
        void result.catch(report);
      }
    } catch (error) {
      report(error);
    }
  };
}
