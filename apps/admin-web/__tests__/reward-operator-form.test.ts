import {
  amountText,
  percentText,
  productText,
  rewardDraft,
  rewardField,
  rewardWire,
} from '../src/screens/authenticated/reward-operator-form';
import type { AuthoringFieldSpec } from '../src/screens/authenticated/commercial-authoring-contract';

const field = (key: string): AuthoringFieldSpec =>
  ({ key, label: key, type: 'text' }) as AuthoringFieldSpec;

describe('reward operator units', () => {
  it('shows stored basis points as a percentage and stored minor units in the currency', () => {
    expect(percentText(50)).toBe('0.5%');
    expect(percentText(500)).toBe('5%');
    expect(percentText(1234)).toBe('12.34%');
    expect(percentText(0)).toBe('0%');
    expect(percentText(null)).toBeNull();
    expect(amountText('20000', 'NGN')).toBe('₦200.00');
    expect(amountText('5', 'NGN')).toBe('₦0.05');
    expect(amountText('20000', 'USD')).toBe('200.00 USD');
    expect(amountText(null, 'NGN')).toBeNull();
  });

  it('round-trips a stored rule into the form and back to the same integers', () => {
    const stored = {
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      percentageBps: 50,
      flatRewardMinor: null,
      minimumRewardMinor: null,
      maximumRewardMinor: '20000',
      campaignCode: null,
      isActive: true,
    };
    const draft = rewardDraft(stored);
    expect(draft.percentageBps).toBe('0.5');
    expect(draft.maximumRewardMinor).toBe('200.00');
    // A field the rule leaves unset stays unset — never coerced to zero.
    expect(draft.minimumRewardMinor).toBeNull();

    const wire = rewardWire(draft);
    expect(wire.percentageBps).toBe(50);
    expect(wire.maximumRewardMinor).toBe('20000');
    expect(wire.flatRewardMinor).toBeNull();
    expect(wire.minimumRewardMinor).toBeNull();
    // Exactness: no floating point anywhere in the conversion.
    expect(rewardWire({ percentageBps: '0.07' }).percentageBps).toBe(7);
    expect(rewardWire({ flat: undefined, flatRewardMinor: '0.01' }).flatRewardMinor).toBe('1');
  });

  it('refuses malformed amounts instead of rounding them', () => {
    expect(() => rewardWire({ percentageBps: '0.555' })).toThrow(/two places/);
    expect(() => rewardWire({ maximumRewardMinor: '200.001' })).toThrow(/two places/);
    expect(() => rewardWire({ maximumRewardMinor: 'abc' })).toThrow(/decimal/);
  });

  it('names the unit each field is typed in, and calls the cap what it caps', () => {
    expect(rewardField(field('productCode'), {}).label).toBe('Product');
    expect(rewardField(field('percentageBps'), {}).label).toBe('Percentage (%)');
    expect(rewardField(field('flatRewardMinor'), { currency: 'NGN' }).label).toBe(
      'Flat reward (NGN)',
    );
    expect(rewardField(field('minimumRewardMinor'), { currency: 'NGN' }).label).toBe(
      'Minimum per reward (NGN)',
    );
    expect(rewardField(field('maximumRewardMinor'), { currency: 'NGN' }).label).toBe(
      'Maximum per reward (NGN)',
    );
    expect(rewardField(field('percentageBps'), {}).type).toBe('text');
  });

  it('labels a product by name and flags a code the catalogue no longer has', () => {
    expect(productText('WALLET_TRANSFER', 'Wallet Transfer')).toEqual({
      label: 'Wallet Transfer (WALLET_TRANSFER)',
      legacy: false,
    });
    expect(productText('OLD_CODE', null)).toEqual({ label: 'OLD_CODE', legacy: true });
    expect(productText(null, 'x')).toBeNull();
  });
});
