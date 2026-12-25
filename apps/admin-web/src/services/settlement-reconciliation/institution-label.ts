/**
 * Readable labels for the reconciliation scope selector and for rows that reference an institution.
 *
 * The scope selector is the one control that decides which institution's money a Finance operator is
 * looking at, so it must name that institution in words a person recognises. `display_name` is
 * optional at registration (`FinancialInstitutionService` writes it straight from the command), so a
 * legitimate institution can have a code and a legal name but no display name. Rendering
 * `${code} — ${displayName}` then produced a dangling "GF_INSTITUTION1234 — " that read as a blank
 * name. This helper resolves the best available label and never emits a trailing separator.
 *
 * Precedence: display name (the operator-facing name) → legal name (the registered entity) → code
 * (the stable identifier) → a explicit "Unnamed institution" marker, so a record is never silent.
 */

export interface InstitutionLabelSource {
  readonly id?: string | null;
  readonly code?: string | null;
  readonly displayName?: string | null;
  readonly legalName?: string | null;
}

export interface InstitutionLabel {
  /** Full label for a selector option or a detail row. */
  readonly label: string;
  /** Which field the label came from, so the UI can say "legal name" when it is not the display name. */
  readonly source: 'DISPLAY_NAME' | 'LEGAL_NAME' | 'CODE' | 'NONE';
  /** Code, when one exists, for the secondary line or a deterministic key. */
  readonly code: string | null;
  /** True when the label is a fallback rather than the institution's display name. */
  readonly isFallback: boolean;
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function institutionLabel(
  source: InstitutionLabelSource | null | undefined,
): InstitutionLabel {
  const code = clean(source?.code);
  const displayName = clean(source?.displayName);
  const legalName = clean(source?.legalName);

  if (displayName) {
    return { label: displayName, source: 'DISPLAY_NAME', code, isFallback: false };
  }
  if (legalName) {
    return { label: legalName, source: 'LEGAL_NAME', code, isFallback: true };
  }
  if (code) {
    return { label: code, source: 'CODE', code, isFallback: true };
  }
  return { label: 'Unnamed institution', source: 'NONE', code: null, isFallback: true };
}

/**
 * Renders a selector option. The code is appended only when it adds information beyond the label
 * itself, so an institution whose only name is its code is not printed twice.
 */
export function institutionOptionLabel(source: InstitutionLabelSource | null | undefined): string {
  const resolved = institutionLabel(source);
  if (!resolved.code) return resolved.label;
  if (resolved.source === 'CODE') return resolved.code;
  return `${resolved.label} (${resolved.code})`;
}

/** Inline hint explaining a fallback, so staff know why a code is showing instead of a name. */
export function institutionFallbackHint(resolved: InstitutionLabel): string | null {
  switch (resolved.source) {
    case 'LEGAL_NAME':
      return 'Display name not recorded; showing the registered legal name.';
    case 'CODE':
      return 'No institution name recorded; showing the institution code.';
    case 'NONE':
      return 'This institution record has no name or code.';
    default:
      return null;
  }
}
