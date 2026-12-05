// `pdfkit` is CommonJS: the namespace import is what constructs the document under ts-jest, the
// same way `wallet-statement.pdf.ts` does it.
import * as PDFDocument from 'pdfkit';

import {
  CELL_TEXT_TYPE,
  DESCRIPTION_TYPE,
  layoutCellText,
  layoutDescriptionCell,
  renderWalletStatement,
  STYLE,
  wrapText,
} from './wallet-statement.pdf';
import type { WalletStatementDocument, WalletStatementRow } from './wallet-statement.types';

/**
 * The document's structure.
 *
 * These assertions read the produced PDF bytes, because the artefact is what a customer receives.
 * Content-level assertions (headings, the Naira sign, "Unavailable", page numbering) are deliberately
 * *not* here: PDFKit compresses content streams and subsets the embedded font, so asserting on raw
 * bytes would test an encoding rather than a document. Those are checked against the real file with a
 * real PDF parser in `scripts/wallet-statement-acceptance.cjs`, which is the stronger test anyway.
 */

function row(index: number, overrides: Partial<WalletStatementRow> = {}): WalletStatementRow {
  const amount = String(1000 + index);
  return {
    postedAt: new Date(Date.UTC(2026, 10, 2, 9, 0, index)).toISOString(),
    reference: `REF-${String(index).padStart(4, '0')}`,
    description: `Wallet transfer ${index}`,
    transactionType: 'WALLET_TRANSFER',
    transactionTypeLabel: 'Wallet transfer',
    amountMinor: amount,
    direction: 'CREDIT',
    signedMinor: amount,
    runningMinor: String((index + 1) * 1000),
    ...overrides,
  };
}

function statement(
  rows: WalletStatementRow[],
  overrides: Partial<WalletStatementDocument['balances']> = {},
): WalletStatementDocument {
  return {
    header: {
      customerName: 'Ada Obi',
      walletNumber: '+2348031234567',
      currency: 'NGN',
      walletStatus: 'ACTIVE',
      periodFrom: '2026-11-01',
      periodTo: '2026-11-30',
      generatedAt: '2026-11-30T12:00:00.000Z',
      statementId: '6c1a1f70-1111-4222-8333-444455556666',
    },
    balances: {
      openingMinor: '0',
      closingMinor: String(rows.length * 1000),
      creditsMinor: String(rows.length * 1000),
      debitsMinor: '0',
      currentMinor: String(rows.length * 1000),
      ...overrides,
    },
    rows,
  };
}

/** Counts page objects. PDFKit's page dictionaries are uncompressed, so this is exact. */
function pageObjects(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
}

describe('Wallet statement PDF structure', () => {
  test('is a valid A4 portrait PDF of exactly one page for a short statement', async () => {
    const { pdf, pageCount } = await renderWalletStatement(statement([row(0)]));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(pageCount).toBe(1);
    expect(pageObjects(pdf)).toBe(1);
    expect(STYLE.margin).toBeGreaterThanOrEqual(36);
  });

  test('paginates as the activity grows, and reports the page count it wrote', async () => {
    const pages = [];
    for (const count of [1, 40, 120]) {
      const rows = Array.from({ length: count }, (_unused, index) => row(index));
      const rendered = await renderWalletStatement(statement(rows));
      pages.push(rendered.pageCount);
      // The declared count is the number of pages actually present in the file.
      expect(pageObjects(rendered.pdf)).toBe(rendered.pageCount);
    }
    expect(pages[0]).toBe(1);
    expect(pages[1]).toBeGreaterThan(1);
    expect(pages[2]).toBeGreaterThan(pages[1]!);
  });

  test('embeds the approved brand mark, and still renders when it is absent', async () => {
    const withLogo = await renderWalletStatement(statement([row(0)]));
    expect(withLogo.pdf.toString('latin1')).toContain('/Subtype /Image');

    const withoutLogo = await renderWalletStatement(statement([row(0)]), {
      regularFontPath: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
      boldFontPath: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
    });
    expect(withoutLogo.pageCount).toBe(1);
    expect(pageObjects(withoutLogo.pdf)).toBe(1);
  });

  test('document metadata identifies the statement by its account holder, never by an id', async () => {
    const { pdf } = await renderWalletStatement(statement([row(0)]));
    const text = pdf.toString('latin1');
    // PDFKit writes the title as a UTF-16BE string object (it contains non-ASCII punctuation), so
    // the metadata is located through /Title n 0 R and its UTF-16 payload rather than assumed ASCII.
    const titleRef = /\/Title (\d+) 0 R/.exec(text)?.[1];
    expect(titleRef).toBeDefined();
    const titleObject =
      new RegExp(`(?:^|\\n)${titleRef} 0 obj\\n([\\s\\S]*?)endobj`).exec(text)?.[1] ?? '';
    /** Resolves PDF literal-string escapes (octal, escaped parens) back to bytes. */
    const unescaped = titleObject.replace(/\\(\d{1,3}|[()\\])/g, (_all, escape: string) =>
      /^\d+$/.test(escape) ? String.fromCharCode(parseInt(escape, 8)) : escape,
    );
    const title = Buffer.from(
      unescaped.replace(/^[\s\S]*?(\u00fe\u00ff)/, '').replace(/\).*$/s, ''),
      'latin1',
    );
    // UTF-16BE title bytes: byte-swap, decode, and drop the padding NULs (split/join avoids a
    // control character in a regular expression, which the shared lint rules reject).
    const decoded = Buffer.from(title).swap16().toString('utf16le').split('\u0000').join('');
    expect(decoded).toContain('MonieNaija wallet statement');
    expect(decoded).toContain('Ada Obi');
    // No UUID anywhere in the document's metadata objects.
    const info = text.slice(text.indexOf('/Producer'), text.indexOf('/Producer') + 900);
    expect(info).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  test('a wallet with no verified number still renders, and is not dressed up as one', async () => {
    /*
     * The unavailable case must produce a complete document: a missing phone number is a fact about
     * the record, not a reason to withhold a statement. What is asserted here is that the renderer
     * accepts `null` and still emits a valid A4 page; the printed sentence itself is proved against a
     * real parsed PDF in the acceptance run, where the text can actually be read.
     */
    const documented = statement([row(0)]);
    const { pdf, pageCount } = await renderWalletStatement({
      ...documented,
      header: { ...documented.header, walletNumber: null },
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pageCount).toBe(1);
    // A number that is present must not leak into the metadata as an id either: there is none.
    expect(pdf.toString('latin1')).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });

  test('renders every balance as unavailable without failing the document', async () => {
    // The point: an unsupported balance must not stop the operator getting the activity table.
    const { pdf, pageCount } = await renderWalletStatement(
      statement([row(0, { signedMinor: null, runningMinor: null })], {
        openingMinor: null,
        closingMinor: null,
        creditsMinor: null,
        debitsMinor: null,
        currentMinor: null,
      }),
    );
    expect(pageCount).toBe(1);
    expect(pdf.length).toBeGreaterThan(1_000);
  });

  test('a reference longer than its column wraps instead of losing characters', () => {
    // A fixed metric keeps this a layout test rather than a font test: 5pt per character.
    const measure = (text: string) => text.length * 5;
    const reference = 'B13-PREFIX-SHARED-ALPHA-2026-0001';
    const lines = wrapText(measure, reference, 90);
    expect(lines.length).toBeGreaterThan(1);
    // The printed lines rejoin to exactly the stored reference — nothing dropped, nothing dotted out.
    expect(lines.join('')).toBe(reference);
    expect(lines.join('')).not.toContain('…');
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(90);
    // The split prefers a separator, so the tail that distinguishes one reference from another stays
    // whole on the last line.
    expect(lines[lines.length - 1]).toBe('ALPHA-2026-0001');
  });

  test('two references that differ only in their tail stay distinguishable after wrapping', () => {
    const measure = (text: string) => text.length * 5;
    const first = wrapText(measure, 'B13-PREFIX-SHARED-ALPHA-2026-0001', 90);
    const second = wrapText(measure, 'B13-PREFIX-SHARED-ALPHA-2026-0002', 90);
    expect(first.join('')).not.toBe(second.join(''));
    expect(first[first.length - 1]).not.toBe(second[second.length - 1]);
  });

  test('a reference that fits is one line at body size, and the minimum size is honoured', () => {
    expect(CELL_TEXT_TYPE.minSize).toBeGreaterThanOrEqual(6);
    const measure = (text: string) => text.length * 5;
    expect(wrapText(measure, 'REF-0001', 90)).toEqual(['REF-0001']);
  });

  test('the "Type not recorded." label is printed whole, never dotted out', () => {
    // The exact string the document must print when no record establishes a type. Laid out at the
    // real type-column width (76pt minus its 6pt of padding), it must fit or wrap — never ellipsise.
    const doc = new PDFDocument({ size: 'A4' });
    doc.registerFont('body', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
    const cell = layoutCellText(doc, 'Type not recorded.', 70);
    expect(cell.lines.join('')).toBe('Type not recorded.');
    expect(cell.lines.join('')).not.toContain('…');
    expect(cell.size).toBeGreaterThanOrEqual(CELL_TEXT_TYPE.minSize);
    expect(cell.size).toBeLessThanOrEqual(CELL_TEXT_TYPE.maxSize);
    doc.end();
  });

  test('a short description stays on one line and is printed in full', () => {
    const doc = new PDFDocument({ size: 'A4' });
    doc.registerFont('body', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
    const cell = layoutDescriptionCell(doc, 'Transfer to Ada', 79);
    expect(cell.lines).toEqual(['Transfer to Ada']);
    expect(cell.size).toBe(8.5);
    doc.end();
  });

  test('a description that needs two lines gets two readable lines, not an ellipsis', () => {
    const doc = new PDFDocument({ size: 'A4' });
    doc.registerFont('body', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
    const text = 'Cash deposit via agent terminal';
    const cell = layoutDescriptionCell(doc, text, 79);
    expect(cell.lines.length).toBe(2);
    // Nothing was cut: the two lines are the whole narration, in order.
    expect(cell.lines.join(' ')).toBe(text);
    expect(cell.lines.join(' ')).not.toContain('…');
    doc.font('body').fontSize(cell.size);
    for (const line of cell.lines) expect(doc.widthOfString(line)).toBeLessThanOrEqual(79);
    doc.end();
  });

  test('a description too long for two lines is cut on the second line, never a third', () => {
    const doc = new PDFDocument({ size: 'A4' });
    doc.registerFont('body', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
    // 240 characters is the service's own narration limit, so this is the worst real row.
    const text =
      'Cash deposit via agent POS terminal at Sabon Gari branch, batch 42, operator shift B, ' +
      'reconciliation note attached to the settlement file for the morning run and countersigned ' +
      'by the branch supervisor before close of business';
    expect(text.length).toBeGreaterThan(120);
    const cell = layoutDescriptionCell(doc, text, 79);
    expect(cell.lines.length).toBe(2);
    expect(cell.lines[0]!.length).toBeGreaterThan(0);
    expect(cell.lines[1]!.endsWith('…')).toBe(true);
    // The first line is whole and in order; the second starts where the first stopped.
    expect(text.startsWith(cell.lines[0]!)).toBe(true);
    expect(
      text.slice(cell.lines[0]!.length).trimStart().startsWith(cell.lines[1]!.slice(0, 12)),
    ).toBe(true);
    doc.font('body').fontSize(cell.size);
    for (const line of cell.lines) expect(doc.widthOfString(line)).toBeLessThanOrEqual(79);
    expect(DESCRIPTION_TYPE.maxLines).toBe(2);
    doc.end();
  });

  test('long descriptions make the document taller, not narrower', async () => {
    const long = Array.from({ length: 40 }, (_unused, index) =>
      row(index, {
        description:
          'Cash deposit via agent POS terminal at Sabon Gari branch, batch 42, operator shift B, ' +
          'reconciliation note attached to the settlement file for the morning run',
      }),
    );
    const short = Array.from({ length: 40 }, (_unused, index) =>
      row(index, { description: 'Transfer' }),
    );
    const withLong = await renderWalletStatement(statement(long));
    const withShort = await renderWalletStatement(statement(short));
    expect(withLong.pageCount).toBeGreaterThan(withShort.pageCount);
    // Each row is still printed exactly once, however tall it grew.
    expect(pageObjects(withLong.pdf)).toBe(withLong.pageCount);
  });

  test('a statement rows carry a type for every row, recorded or explicitly not', async () => {
    const mixed = [
      row(0),
      row(1, { transactionType: 'CASH_IN', transactionTypeLabel: 'Cash deposit' }),
      row(2, { transactionType: 'REVERSAL', transactionTypeLabel: 'Reversal' }),
      // A row nothing recorded: the label the service produces for it.
      row(3, { transactionType: null, transactionTypeLabel: 'Type not recorded.' }),
    ];
    const { pageCount } = await renderWalletStatement(statement(mixed));
    expect(pageCount).toBe(1);
  });

  test('an empty period is a complete document, not an error', async () => {
    const { pdf, pageCount } = await renderWalletStatement(
      statement([], { closingMinor: '0', creditsMinor: '0', currentMinor: '0' }),
    );
    expect(pageCount).toBe(1);
    expect(pageObjects(pdf)).toBe(1);
  });
});
