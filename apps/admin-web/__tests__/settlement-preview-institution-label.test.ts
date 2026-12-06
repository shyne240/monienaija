import {
  institutionFallbackHint,
  institutionLabel,
  institutionOptionLabel,
} from '../src/services/settlement-reconciliation/institution-label';

describe('institutionLabel — the selector must name the institution', () => {
  it('prefers the operator-facing display name', () => {
    const resolved = institutionLabel({
      id: 'i1',
      code: 'GF_INST1',
      displayName: 'Lagos Microfinance Bank',
      legalName: 'Lagos Microfinance Bank Limited',
    });

    expect(resolved.label).toBe('Lagos Microfinance Bank');
    expect(resolved.source).toBe('DISPLAY_NAME');
    expect(resolved.isFallback).toBe(false);
    expect(institutionFallbackHint(resolved)).toBeNull();
  });

  it('falls back to the registered legal name when no display name was recorded', () => {
    const resolved = institutionLabel({
      id: 'i1',
      code: 'GF_INST1',
      displayName: null,
      legalName: 'Governed Institution ABC123 Limited',
    });

    expect(resolved.label).toBe('Governed Institution ABC123 Limited');
    expect(resolved.source).toBe('LEGAL_NAME');
    expect(resolved.isFallback).toBe(true);
    expect(institutionFallbackHint(resolved)).toMatch(/registered legal name/i);
  });

  it('treats an empty or whitespace display name as absent, not as a name', () => {
    expect(
      institutionLabel({ code: 'GF_INST1', displayName: '   ', legalName: 'Legal Ltd' }).label,
    ).toBe('Legal Ltd');
    expect(institutionLabel({ code: 'GF_INST1', displayName: '' }).label).toBe('GF_INST1');
  });

  it('falls back to the code and explains it', () => {
    const resolved = institutionLabel({ code: 'GF_INST1' });

    expect(resolved.label).toBe('GF_INST1');
    expect(resolved.source).toBe('CODE');
    expect(institutionFallbackHint(resolved)).toMatch(/showing the institution code/i);
  });

  it('never returns a blank label even for a nameless record', () => {
    const resolved = institutionLabel({ id: 'i1' });

    expect(resolved.label).toBe('Unnamed institution');
    expect(resolved.source).toBe('NONE');
    expect(institutionFallbackHint(resolved)).toMatch(/no name or code/i);
  });

  it('tolerates a missing source entirely', () => {
    expect(institutionLabel(null).label).toBe('Unnamed institution');
    expect(institutionLabel(undefined).source).toBe('NONE');
  });
});

describe('institutionOptionLabel — selector options', () => {
  it('appends the code for disambiguation when a name exists', () => {
    expect(
      institutionOptionLabel({ code: 'GF_INST1', displayName: 'Lagos Microfinance Bank' }),
    ).toBe('Lagos Microfinance Bank (GF_INST1)');
  });

  it('does not print the code twice when the code is the only name', () => {
    expect(institutionOptionLabel({ code: 'GF_INST1' })).toBe('GF_INST1');
  });

  it('never emits a dangling separator when the name is missing', () => {
    // The defect this guards: `${code} — ${displayName}` rendered "GF_INST1 — ".
    const label = institutionOptionLabel({ code: 'GF_INST1', displayName: null, legalName: null });
    expect(label).toBe('GF_INST1');
    expect(label.trimEnd()).not.toMatch(/—$/);
    expect(label).not.toMatch(/—\s*$/);
  });

  it('uses the legal name when there is no display name', () => {
    expect(
      institutionOptionLabel({ code: 'GF_INST1', displayName: null, legalName: 'Legal Ltd' }),
    ).toBe('Legal Ltd (GF_INST1)');
  });
});
