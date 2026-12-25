/**
 * Older cases were numbered with a long code; people cannot read that out. Show its first eight
 * characters, which is how Admin Web shows the same case. New cases are already short.
 */
export const shortCaseNumber = (reference: string): string => {
  const old = /^SUP-([0-9a-f]{8})-[0-9a-f-]{27}$/i.exec(reference);
  return old ? `SUP-${old[1]!.toUpperCase()}` : reference;
};
