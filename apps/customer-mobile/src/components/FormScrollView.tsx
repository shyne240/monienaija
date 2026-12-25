import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, ScrollViewProps, TextInput, View } from 'react-native';

/** Room kept under the focused field so its error text and the next control stay visible. */
const BELOW_FIELD = 96;
const ABOVE_FIELD = 28;
/** Shorter than this, usually because the keyboard is open, decorative artwork gives way. */
const COMPACT_HEIGHT = 470;

/**
 * Scroll view for any screen with typing. App.tsx shrinks the whole app above the keyboard; this
 * then brings the focused field into the space that is left, both when the keyboard opens and when
 * focus moves to another field while it is already open.
 */
export function FormScrollView({
  onCompactChange,
  onLayout,
  onScroll,
  children,
  ...props
}: ScrollViewProps & { onCompactChange?: (compact: boolean) => void }) {
  const scroll = useRef<ScrollView>(null);
  const viewport = useRef(0);
  const offset = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const reveal = useCallback(() => {
    clearTimeout(timer.current);
    // Wait for the resize to reach layout; measuring earlier uses the old height.
    timer.current = setTimeout(() => {
      const field = TextInput.State.currentlyFocusedInput?.();
      const content = (
        scroll.current as unknown as { getInnerViewRef?: () => View | null } | null
      )?.getInnerViewRef?.();
      if (!field?.measureLayout || !content || !viewport.current) return;
      field.measureLayout(
        content,
        (_x, y, _width, height) => {
          const highest = Math.max(0, y - ABOVE_FIELD);
          const lowest = y + height + BELOW_FIELD - viewport.current;
          if (offset.current >= lowest && offset.current <= highest) return;
          scroll.current?.scrollTo({ y: Math.min(highest, Math.max(0, lowest)), animated: true });
        },
        () => undefined,
      );
    }, 120);
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', reveal);
    return () => {
      shown?.remove?.();
      clearTimeout(timer.current);
    };
  }, [reveal]);

  return (
    <ScrollView
      ref={scroll}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={64}
      {...props}
      // Focus bubbles from the fields inside; ScrollView's types leave the event out.
      {...{ onFocus: reveal }}
      onScroll={(event) => {
        offset.current = event.nativeEvent.contentOffset.y;
        onScroll?.(event);
      }}
      onLayout={(event) => {
        viewport.current = event.nativeEvent.layout.height;
        onCompactChange?.(viewport.current < COMPACT_HEIGHT);
        reveal();
        onLayout?.(event);
      }}
    >
      {children}
    </ScrollView>
  );
}

/** `[compact, setCompact]` for hiding artwork while there is little room. */
export function useCompact() {
  return useState(false);
}
