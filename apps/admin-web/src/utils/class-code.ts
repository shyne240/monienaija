/** The system code for a class or profile, made from its name so nobody has to invent one. */
export const classCodeFrom = (name: string): string =>
  name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
