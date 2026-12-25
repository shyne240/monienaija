/** System codes such as `LEVEL_1` or `IN_PROGRESS` as staff read them: "Level 1", "In progress". */
const KEEP = new Set(['KYC', 'SMS', 'NGN', 'ID', 'AML', 'PEP', 'BVN', 'NIN', 'MFA', 'API', 'CSV']);

export function plainWords(value: string): string {
  if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(value) || KEEP.has(value)) return value;
  const words = value.split('_').map((word) => (KEEP.has(word) ? word : word.toLowerCase()));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
