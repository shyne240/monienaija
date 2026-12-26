/**
 * Wording of the automatic money messages on the app's Notifications page.
 *
 * A wording may use the blanks listed for it, written like {amount}. Words inside [ ] are left out
 * when the blank inside them has nothing to show: "You received {amount}[ from {name}]." reads
 * properly with or without a name.
 */
export interface MoneyWording {
  title: string;
  body: string;
}
export interface MoneyWordingDefinition extends MoneyWording {
  /** When staff see it: a plain name for the event. */
  name: string;
  blanks: readonly string[];
}

export const MONEY_WORDINGS: Record<string, MoneyWordingDefinition> = {
  'money.received': {
    name: 'Money from another MonieNaija customer',
    title: 'Money received',
    body: 'You received {amount}[ from {name}].[ Note: {note}.]',
    blanks: ['amount', 'name', 'note'],
  },
  'money.sent': {
    name: 'Money sent to another MonieNaija customer',
    title: 'Money sent',
    body: 'You sent {amount}[ to {name}].[ Note: {note}.]',
    blanks: ['amount', 'name', 'note'],
  },
  'money.funded': {
    name: 'Money added to the wallet',
    title: 'Wallet funded',
    body: '{amount} was added to your wallet.',
    blanks: ['amount'],
  },
  'money.bank_in': {
    name: 'Money from a bank',
    title: 'Money received',
    body: '{amount} was added to your wallet.',
    blanks: ['amount'],
  },
  'money.bank_sent': {
    name: 'Transfer to a bank finished',
    title: 'Bank transfer completed',
    body: 'Your transfer of {amount}[ to {name}] was completed.[ Note: {note}.]',
    blanks: ['amount', 'name', 'note'],
  },
  'money.bank_returned': {
    name: 'Transfer to a bank came back',
    title: 'Bank transfer returned',
    body: 'Your transfer of {amount}[ to {name}] did not go through. The money is back in your wallet.',
    blanks: ['amount', 'name'],
  },
  'money.schedule_failed': {
    name: 'Scheduled transfer not sent',
    title: 'Scheduled transfer not sent',
    body: 'Your scheduled transfer of {amount}[ to {name}] was not sent because {reason}. Nothing was taken.[ {stopped}]',
    blanks: ['amount', 'name', 'reason', 'stopped'],
  },
};

const BLANK = /\{([a-z]+)\}/g;

/** Fills the blanks; bracketed words disappear when a blank inside them is empty. */
export function fillWording(body: string, values: Record<string, string | null>): string {
  const fill = (text: string) =>
    text.replace(BLANK, (_whole, blank: string) => values[blank] ?? '');
  return fill(
    body.replace(/\[([^[\]]*)\]/g, (_whole, inner: string) =>
      [...inner.matchAll(BLANK)].every((match) => values[match[1]!]) ? inner : '',
    ),
  ).trim();
}

/** Says what is wrong with a wording, or null when it can be used. */
export function wordingProblem(eventKey: string, body: string): string | null {
  const definition = MONEY_WORDINGS[eventKey];
  if (!definition) return 'Choose one of the automatic messages.';
  for (const match of body.matchAll(/\{([^{}]*)\}/g))
    if (!definition.blanks.includes(match[1]!))
      return `{${match[1]!.slice(0, 20)}} cannot be used here. Use ${definition.blanks.map((b) => `{${b}}`).join(', ')}.`;
  if (/[{}]/.test(body.replace(BLANK, ''))) return 'Each blank must be written like {amount}.';
  if (/[[\]]/.test(body.replace(/\[[^[\]]*\]/g, ''))) return 'Each [ needs a matching ].';
  if (!body.includes('{amount}'))
    return 'Keep {amount} in the message, so the customer sees how much.';
  if (definition.blanks.includes('reason') && !body.includes('{reason}'))
    return 'Keep {reason} in the message, so the customer knows why.';
  return null;
}

/** Sample values, used only to show staff how the finished message reads. */
export const SAMPLE_BLANKS: Record<string, string> = {
  amount: '₦2,500.00',
  name: 'Ada Okafor',
  note: 'Lunch',
  reason: 'there was not enough money in your wallet',
  stopped: 'It has now been stopped.',
};
