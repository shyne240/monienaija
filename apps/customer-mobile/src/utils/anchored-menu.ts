import type { View } from 'react-native';

export type WindowRect = { x: number; y: number; width: number; height: number };

export function measureWindow(
  node: Pick<View, 'measureInWindow'>,
  done: (rect: WindowRect) => void,
) {
  node.measureInWindow((x, y, width, height) => done({ x, y, width, height }));
}

export function anchoredMenuPosition(
  anchor: WindowRect,
  root: WindowRect,
  width: number,
  height: number,
) {
  const margin = 8;
  const left = Math.max(
    margin,
    Math.min(anchor.x + anchor.width - root.x - width, root.width - width - margin),
  );
  const below = anchor.y + anchor.height - root.y + 4;
  const top = Math.max(
    margin,
    Math.min(
      below + height <= root.height - margin ? below : anchor.y - root.y - height - 4,
      root.height - height - margin,
    ),
  );
  return { left, top };
}
