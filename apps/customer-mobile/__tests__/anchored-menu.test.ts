import { anchoredMenuPosition } from '../src/utils/anchored-menu';

describe('anchored recipient menu position', () => {
  test.each([320, 390])(
    'clamps horizontal position and opens above at the bottom, width %i',
    (width) => {
      const root = { x: 0, y: 64, width, height: 504 };
      const anchor = { x: width - 48, y: 510, width: 44, height: 44 };
      const point = anchoredMenuPosition(anchor, root, 148, 56);
      expect(point.left).toBeGreaterThanOrEqual(8);
      expect(point.left + 148).toBeLessThanOrEqual(width - 8);
      expect(point.top + root.y + 56).toBeLessThan(anchor.y);
      expect(point.top + 56).toBeLessThanOrEqual(root.height - 8);
    },
  );
  test('opens below when there is room and accounts for the root origin', () => {
    const root = { x: 0, y: 64, width: 320, height: 504 };
    const anchor = { x: 250, y: 180, width: 44, height: 44 };
    const point = anchoredMenuPosition(anchor, root, 148, 56);
    expect(point.top).toBe(164);
    expect(point.left).toBe(146);
  });
});
