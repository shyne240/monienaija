import { plainReference } from './plain-reference';

describe('plainReference', () => {
  it.each([
    ['MN000107', '000107'],
    ['MN000000000092', '000092'],
    ['MN1234567', '1234567'],
    ['000112', '000112'],
    ['C2C-123456', 'C2C-123456'],
  ])('shows %s as %s', (stored, shown) => expect(plainReference(stored)).toBe(shown));
  it('leaves nothing as nothing', () => {
    expect(plainReference(null)).toBeNull();
    expect(plainReference(undefined)).toBeUndefined();
  });
});
