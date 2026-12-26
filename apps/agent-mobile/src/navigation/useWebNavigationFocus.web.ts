import * as React from 'react';
import { useNavigationState } from '@react-navigation/native';

/**
 * Native-stack hides/unmounts the old web screen without moving DOM focus. Browsers then
 * focus BODY. Remember the opener of each pushed route and focus the new page's heading;
 * when a route is popped, restore that opener if it is still available and visible.
 * Native platforms intentionally use the navigator's own accessibility behaviour.
 */
export function useWebNavigationFocus(): void {
  const state = useNavigationState((value) => value);
  const latestState = React.useRef(state);
  latestState.current = state;
  const activeKey = state?.routes[state.index]?.key;
  const previous = React.useRef<typeof state>();
  const lastFocused = React.useRef<HTMLElement | null>(null);
  const openers = React.useRef(
    new Map<string, { element: HTMLElement; testId: string | null; sourceKey: string }>(),
  );

  React.useEffect(() => {
    const record = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target !== document.body) {
        lastFocused.current = event.target;
      }
    };
    document.addEventListener('focusin', record);
    return () => document.removeEventListener('focusin', record);
  }, []);

  React.useEffect(() => {
    const state = latestState.current;
    const before = previous.current;
    previous.current = state;
    if (!state || !before) return;
    const oldRoute = before.routes[before.index];
    const newRoute = state.routes[state.index];
    if (!oldRoute || !newRoute || oldRoute.key === newRoute.key) return;

    const isBack =
      before.routes.some((route) => route.key === newRoute.key) &&
      !state.routes.some((route) => route.key === oldRoute.key);
    const tabTestId =
      isBack && lastFocused.current?.getAttribute('role') === 'tab'
        ? lastFocused.current.getAttribute('data-testid')
        : null;
    let restore: { element: HTMLElement; testId: string | null; sourceKey: string } | undefined;
    if (isBack) {
      restore = openers.current.get(oldRoute.key);
      if (restore?.sourceKey !== newRoute.key) restore = undefined;
      openers.current.delete(oldRoute.key);
    } else if (lastFocused.current && lastFocused.current !== document.body) {
      openers.current.set(newRoute.key, {
        element: lastFocused.current,
        testId: lastFocused.current.getAttribute('data-testid'),
        sourceKey: oldRoute.key,
      });
    }
    for (const key of openers.current.keys()) {
      if (!state.routes.some((route) => route.key === key)) openers.current.delete(key);
    }
    // Don't steal focus if the user has already moved it while the new screen renders.
    const original = document.activeElement;
    let frame = 0;
    let attempts = 0;
    const visible = (element: HTMLElement) =>
      element.isConnected &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden' &&
      !element.closest('[aria-hidden="true"], [inert]');
    const available = (element: HTMLElement) =>
      visible(element) &&
      !element.matches(':disabled') &&
      !element.closest('[aria-disabled="true"]');
    const focus = () => {
      if (document.activeElement !== document.body && document.activeElement !== original) return;
      // Tab destinations are siblings: returning via the Home tab should focus the
      // selected Home tab, not the History tab which originally opened the route.
      let target = tabTestId
        ? Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find(
            (element) => element.getAttribute('data-testid') === tabTestId && available(element),
          )
        : undefined;
      if (!target && !tabTestId) target = restore?.element;
      if (target && !available(target)) target = undefined;
      if (!target && !tabTestId && restore?.testId) {
        target = Array.from(document.querySelectorAll<HTMLElement>('[data-testid]')).find(
          (element) =>
            element.getAttribute('data-testid') === restore?.testId && available(element),
        );
      }
      if (!target) {
        target = Array.from(document.querySelectorAll<HTMLElement>('h1[role="heading"]')).find(
          visible,
        );
        if (target) {
          target.tabIndex = -1;
          target.style.outline = '2px solid #147a49';
          target.style.outlineOffset = '3px';
          target.addEventListener(
            'blur',
            () => {
              if (target) target.style.outline = '';
            },
            { once: true },
          );
        }
      }
      // Screens without a standard header (such as Home) still need a usable target.
      if (!target) {
        target = Array.from(
          document.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).find(available);
      }
      if (target) target.focus();
      else if (++attempts < 30) frame = requestAnimationFrame(focus);
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [activeKey]);
}
