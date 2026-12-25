import { useEffect } from 'react';

interface StepNavigation {
  addListener?: (
    event: 'beforeRemove',
    listener: (event: {
      preventDefault: () => void;
      data?: { action?: { type?: string } };
    }) => void,
  ) => () => void;
}

/**
 * Makes the header arrow and Android's back button step back inside a multi-step screen.
 * Pass `null` on the first step so back leaves the screen as usual. Only an actual "back" is
 * intercepted: signing out or going Home always works.
 */
export function useStepBack(navigation: unknown, onBack: (() => void) | null): void {
  useEffect(() => {
    const target = navigation as StepNavigation | undefined;
    if (!onBack || !target?.addListener) return;
    return target.addListener('beforeRemove', (event) => {
      const type = event.data?.action?.type;
      if (type && type !== 'GO_BACK' && type !== 'POP') return;
      event.preventDefault();
      onBack();
    });
  }, [navigation, onBack]);
}
