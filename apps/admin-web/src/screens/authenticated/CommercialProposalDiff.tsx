import './commercial-config.css';
import React from 'react';

/**
 * Approved frame P05 — the checker's CURRENT / PROPOSED table.
 *
 * The frame's argument is in its subtitle: "Another authorized operator reviews the same rule, scope
 * and effective instant." A checker's job is to confirm that two payloads are what the maker claims,
 * so the table puts the two values side by side and lets the difference be seen rather than
 * described.
 *
 * Three rules this component enforces, each traceable to the pack:
 *
 *  1. **Money renders as naira, rates as percentages.** The pack's own example is "₦20.00 → ₦25.00"
 *     and "0.50%", not "2000 → 2500" and "50". Exact minor units stay available but demoted.
 *  2. **Unconfigured is not zero.** A missing current value reads "Not configured", never "₦0.00",
 *     because zero is a real price and the two must not look alike.
 *  3. **Unchanged fields are still shown.** A checker who only sees the diff cannot tell whether the
 *     maker also moved the effective instant, and the pack is explicit that the scope and instant
 *     are part of what is being approved.
 */

export type CommercialValueKind = 'money' | 'rate' | 'instant' | 'text' | 'boolean' | 'version';

export interface DiffRow {
  /** Human field name, as the frame labels it ("Flat component", "Rate", "Effective from"). */
  label: string;
  /** What the saved record currently holds. `null` means genuinely not configured. */
  current: string | number | boolean | null | undefined;
  /** What the proposal would write. */
  proposed: string | number | boolean | null | undefined;
  kind: CommercialValueKind;
  /** Currency for `money` rows; defaults to NGN. */
  currency?: string;
}

/**
 * Formats one value for display. Returns a string in every case so a row never renders blank —
 * blank is indistinguishable from "did not load", which is the failure this table exists to avoid.
 */
export function formatCommercialValue(
  value: string | number | boolean | null | undefined,
  kind: CommercialValueKind,
  currency = 'NGN',
): string {
  if (value === null || value === undefined || value === '') return 'Not configured';

  if (kind === 'money') {
    const symbol = currency === 'NGN' ? '₦' : `${currency} `;
    const raw = String(value).trim();
    if (!/^-?\d+$/.test(raw)) return 'Not configured';
    const negative = raw.startsWith('-');
    const digits = (negative ? raw.slice(1) : raw).padStart(3, '0');
    const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${negative ? '-' : ''}${symbol}${whole}.${digits.slice(-2)}`;
  }

  if (kind === 'rate') {
    const raw = String(value).trim();
    if (!/^-?\d+$/.test(raw)) return 'Not configured';
    return `${(Number(raw) / 100).toFixed(2)}%`;
  }

  if (kind === 'boolean') {
    return value === true || value === 'true' ? 'Yes' : 'No';
  }

  if (kind === 'instant') {
    const raw = String(value).trim();
    if (!raw) return 'Not configured';
    const at = Date.parse(raw);
    if (Number.isNaN(at)) return raw;
    // WAT is the operating timezone in the frames; the exact UTC instant stays in diagnostics.
    return `${formatInstant(at)} WAT`;
  }

  return String(value);
}

function formatInstant(at: number): string {
  const d = new Date(at + 60 * 60 * 1000); // WAT = UTC+1, no DST.
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = d.getUTCDate();
  const month = months[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} · ${hh}:${mm}`;
}

/** Whether a row actually changes. Compared on the RAW values, not the formatted strings. */
export function isChanged(row: DiffRow): boolean {
  const norm = (v: string | number | boolean | null | undefined) =>
    v === null || v === undefined || v === '' ? '\u0000absent' : String(v);
  return norm(row.current) !== norm(row.proposed);
}

export function CommercialProposalDiff({
  heading,
  rows,
  reason,
  maker,
  diagnostics,
}: {
  heading: string;
  rows: DiffRow[];
  reason?: string | null;
  maker?: string | null;
  diagnostics?: React.ReactNode;
}) {
  const changedCount = rows.filter(isChanged).length;

  return (
    <section className="mn-cfg__diff" aria-label={`Comparison for ${heading}`}>
      <div className="mn-cfg__diff-head">
        <h3 className="mn-cfg__aside-title">{heading}</h3>
        <p className="mn-cfg__diff-summary">
          {changedCount === 0
            ? 'No field differs from the saved record.'
            : `${changedCount} of ${rows.length} field${rows.length === 1 ? '' : 's'} would change.`}
        </p>
      </div>

      <table className="mn-cfg__diff-table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Current</th>
            <th scope="col">Proposed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const changed = isChanged(row);
            return (
              <tr key={row.label} className={changed ? 'mn-cfg__diff-row--changed' : undefined}>
                <th scope="row">{row.label}</th>
                <td>{formatCommercialValue(row.current, row.kind, row.currency)}</td>
                <td>
                  {formatCommercialValue(row.proposed, row.kind, row.currency)}
                  {/*
                    A changed cell is flagged in text as well as colour. Colour alone would be
                    invisible to a colour-blind checker, and this is the one screen where missing a
                    change matters most.
                  */}
                  {changed ? <span className="mn-cfg__diff-flag">changed</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {reason !== undefined ? (
        <dl className="mn-cfg__facts mn-cfg__diff-meta">
          <div className="mn-cfg__fact">
            <dt>Reason</dt>
            <dd>{reason || 'Not recorded'}</dd>
          </div>
          {maker ? (
            <div className="mn-cfg__fact">
              <dt>Maker</dt>
              <dd>{maker}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {diagnostics ? <div className="mn-cfg__diagnostics">{diagnostics}</div> : null}
    </section>
  );
}
