import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// `pdfkit` is CommonJS; the namespace import is what works under both ts-jest and `nest build`.
import * as PDFDocument from 'pdfkit';

import {
  formatMoney,
  formatSignedMoney,
  groupedDecimal,
  lagosDateTime,
  LAGOS_TIME_ZONE,
  statementReference,
} from './wallet-statement.format';
import { TRANSACTION_TYPE_NOT_RECORDED } from './wallet-statement-transaction-type';
import { walletNumberLine } from './wallet-statement-wallet-number';
import type { WalletStatementDocument } from './wallet-statement.types';

/**
 * Branded wallet statement PDF.
 *
 * This module is layout only. It receives an already-authorised, already-scoped document and turns
 * it into pages; it never queries, never decides what is visible, and never fills a gap. A `null`
 * balance is printed as the word "Unavailable", because a document that shows `NGN 0.00` where the
 * ledger could not answer is actively misleading about money.
 *
 * ## Why PDFKit with an embedded font
 *
 * The document has to render the Naira sign, the mask bullets and ordinary punctuation. The PDF base
 * 14 fonts do not carry `₦`, and a statement that prints `#` or a blank box for the currency is not
 * acceptable on a financial document, so a Unicode TTF (DejaVu Sans, packaged as a dependency and
 * therefore present in every deployment) is embedded and subset. `pdfkit` also gives explicit
 * control of page breaks, which is what makes "the table never splits a row across pages" provable.
 */

export const STYLE = {
  margin: 42,
  headerHeight: 96,
  footerHeight: 42,
  accent: '#0B6B45',
  accentSoft: '#E7F2EC',
  ink: '#14211C',
  muted: '#5C6B65',
  rule: '#CBDCD3',
  rowStripe: '#F6FAF7',
  bodySize: 8.5,
  smallSize: 7.5,
  titleSize: 17,
} as const;

/** Page geometry for A4, in points. */
export const PAGE = { width: 595.28, height: 841.89 } as const;

/**
 * Column widths in points, summing to the A4 content width (595.28 - 2 × 42 = 511.28).
 *
 * The date column holds a full `YYYY-MM-DD HH:mm` Lagos stamp: a truncated date on a financial
 * statement is worse than a narrower narration, so the date gets the space and the description
 * ellipsises instead.
 *
 * A **reference** is never shortened. It is the one field staff quote to support when a customer
 * disputes a row, and two references that differ only in their tail (`…-2026-0001` and
 * `…-2026-0002`) are indistinguishable once the tail is cut off. Long references shrink a little and
 * then wrap onto continuation lines inside their cell, and that row grows to hold them; the amounts
 * and balances stay on the first line, at their normal size, next to the same row.
 *
 * The **type** column carries the transaction type recorded by the operation that posted the entry,
 * or the literal "Type not recorded." It gets the same treatment as a reference — it is never cut
 * off, because a cut-off type ("Cash withdraw…") is a different claim from the recorded one — so it
 * shrinks and wraps rather than ellipsising.
 *
 * The **description** is the one cell that is genuinely free text, and it wraps: two readable lines at
 * body size before anything is cut off, and only then an ellipsis on the second line. A narration that
 * used to read "Cash deposit via…" now reads "Cash deposit via agent POS / terminal, Sabon Gari…",
 * which is the difference between a row a customer can recognise and one they cannot. The row grows to
 * hold its two lines, and a grown row still moves to the next page whole.
 */
const COLUMNS = [
  { key: 'date', label: 'Date (Lagos)', width: 84, align: 'left' as const },
  { key: 'reference', label: 'Reference', width: 78, align: 'left' as const },
  { key: 'type', label: 'Type', width: 76, align: 'left' as const },
  { key: 'description', label: 'Description', width: 85, align: 'left' as const },
  { key: 'debit', label: 'Debit', width: 62, align: 'right' as const },
  { key: 'credit', label: 'Credit', width: 62, align: 'right' as const },
  { key: 'balance', label: 'Balance', width: 64.28, align: 'right' as const },
] as const;

export interface StatementAssets {
  /** Approved brand mark (PNG). Omitted from the document when absent, never faked. */
  readonly logoPath?: string;
  readonly regularFontPath: string;
  readonly boldFontPath: string;
}

/**
 * Resolves the brand mark and the fonts from the repository, so a deployment that ships the files
 * always renders a complete document and a developer running from source does too.
 */
export function defaultStatementAssets(): StatementAssets {
  const candidates = [
    join(process.cwd(), 'apps/admin-web/public/favicon.png'),
    join(__dirname, '../../../../apps/admin-web/public/favicon.png'),
  ];
  const logoPath = candidates.find((candidate) => existsSync(candidate));
  return {
    ...(logoPath ? { logoPath } : {}),
    regularFontPath: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
    boldFontPath: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
  };
}

/**
 * Lays out a never-truncated cell (a reference, or a transaction type) for its column: one line at
 * body size when it fits, a smaller size when a small reduction is enough, and wrapped lines when it
 * is genuinely long. Never truncates.
 */
export function layoutCellText(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
): { readonly size: number; readonly lines: readonly string[] } {
  doc.font('body');
  for (
    let size = CELL_TEXT_TYPE.maxSize;
    size >= CELL_TEXT_TYPE.minSize;
    size = Math.round((size - CELL_TEXT_TYPE.sizeStep) * 100) / 100
  ) {
    doc.fontSize(size);
    if (doc.widthOfString(text) <= width) return { size, lines: [text] };
  }
  doc.fontSize(CELL_TEXT_TYPE.minSize);
  return {
    size: CELL_TEXT_TYPE.minSize,
    lines: wrapText((value) => doc.widthOfString(value), text, width),
  };
}

/** Truncates to a column width using the embedded font's real metrics, not a character guess. */
function fit(doc: PDFKit.PDFDocument, text: string, width: number): string {
  if (doc.widthOfString(text) <= width) return text;
  let cut = text;
  while (cut.length > 1 && doc.widthOfString(`${cut}…`) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/**
 * Typography for a never-truncated cell, used by the reference and type columns. Text wider than its
 * column is set down to `minSize`, and below that it wraps; the whole string is always printed, so
 * `text` and the joined lines are equal.
 */
export const CELL_TEXT_TYPE = {
  maxSize: STYLE.bodySize,
  minSize: 6.5,
  sizeStep: 0.25,
  lineHeightRatio: 1.32,
} as const;

/** Base row height in points; a wrapped cell makes its row taller, never narrower. */
export const ROW_HEIGHT = 15;

/**
 * Description column typography and its wrap limit.
 *
 * A statement row may use at most two lines for the narration. Two lines is where a reader stops
 * scanning a table row and starts reading a paragraph, and the third line would only ever hold the
 * tail of a narration that the journal already limits to 240 characters. Past the limit the second
 * line ends in an ellipsis rather than the row growing further.
 */
export const DESCRIPTION_TYPE = {
  maxLines: 2,
  lineHeightRatio: 1.32,
} as const;

/**
 * Wraps prose on word boundaries, so a line break never splits a word that would have fitted.
 *
 * Only a single word wider than the column is broken on characters, which keeps the function total:
 * it always returns at least one line and never loops.
 */
function wrapWords(
  measure: (text: string) => number,
  text: string,
  width: number,
): readonly string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter((value) => value.length > 0)) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (measure(candidate) <= width) {
      line = candidate;
      continue;
    }
    if (line !== '') {
      lines.push(line);
      line = '';
    }
    if (measure(word) <= width) {
      line = word;
      continue;
    }
    let fitChars = word.length - 1;
    while (fitChars > 1 && measure(word.slice(0, fitChars)) > width) fitChars -= 1;
    lines.push(word.slice(0, fitChars));
    line = word.slice(fitChars);
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * Lays out the narration for its column: one line when it fits, two lines when wrapping to two is
 * enough, and two lines with an ellipsis when it is not. Never more than two lines, so a single
 * verbose narration cannot swallow a third of the page.
 */
export function layoutDescriptionCell(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
): { readonly size: number; readonly lines: readonly string[] } {
  doc.font('body').fontSize(STYLE.bodySize);
  const measure = (value: string) => doc.widthOfString(value);
  if (measure(text) <= width) return { size: STYLE.bodySize, lines: [text] };
  const wrapped = wrapWords(measure, text, width);
  if (wrapped.length <= DESCRIPTION_TYPE.maxLines) {
    return { size: STYLE.bodySize, lines: wrapped };
  }
  /*
   * Too long for two lines: keep the first line as wrapped, then fit as much of the REST as the
   * second line holds, ending in an ellipsis. The reader sees the start of the narration and knows it
   * continues, instead of seeing the first line cut in the middle of a word.
   */
  const rest = wrapped.slice(1).join(' ');
  return { size: STYLE.bodySize, lines: [wrapped[0]!, fit(doc, rest, width)] };
}

/**
 * Breaks `text` into lines no wider than `width`, without ever dropping a character.
 *
 * Breaks prefer a separator (`-`, `_`, `/`, `.`, space) in the second half of the line, so a
 * reference splits between its segments rather than mid-word; when no separator is available it
 * breaks on the last character that fits. `lines.join('') === text` always holds, which is what makes
 * "the reference is printed in full" checkable.
 */
export function wrapText(
  measure: (text: string) => number,
  text: string,
  width: number,
): readonly string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    if (measure(rest) <= width) {
      lines.push(rest);
      break;
    }
    let fitChars = rest.length - 1;
    while (fitChars > 1 && measure(rest.slice(0, fitChars)) > width) fitChars -= 1;
    const window = rest.slice(0, fitChars);
    const separator = Math.max(
      window.lastIndexOf('-'),
      window.lastIndexOf('_'),
      window.lastIndexOf('/'),
      window.lastIndexOf('.'),
      window.lastIndexOf(' '),
    );
    // Only honour a separator that keeps a usable amount of text on the line.
    const cut =
      separator > 0 && separator + 1 >= Math.floor(fitChars / 2) ? separator + 1 : fitChars;
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut);
    if (lines.length > 64) {
      // Defensive: a reference this long is not real, but the loop must still terminate with the
      // full string preserved.
      lines.push(rest);
      break;
    }
  }
  return lines;
}

export interface RenderedStatement {
  readonly pdf: Buffer;
  readonly pageCount: number;
}

/**
 * Renders the statement.
 *
 * Layout invariants, each of which the tests and the browser acceptance check:
 *  - the brand header appears on every page, so a detached page is still attributable;
 *  - the table header repeats after every page break;
 *  - a row is never split: a row that does not fit moves whole to the next page;
 *  - every page carries "Page n of m", which requires measuring before drawing, so the document is
 *    rendered twice in memory — a draft pass to learn the page count, then the real pass.
 */
export async function renderWalletStatement(
  statement: WalletStatementDocument,
  assets: StatementAssets = defaultStatementAssets(),
): Promise<RenderedStatement> {
  const logo =
    assets.logoPath && existsSync(assets.logoPath) ? readFileSync(assets.logoPath) : null;
  const draft = await layout(statement, assets, logo, { countOnly: true });
  const final = await layout(statement, assets, logo, {
    countOnly: false,
    pageCount: draft.pageCount,
  });
  return { pdf: final.pdf, pageCount: final.pageCount };
}

async function layout(
  statement: WalletStatementDocument,
  assets: StatementAssets,
  logo: Buffer | null,
  mode: { countOnly: boolean; pageCount?: number },
): Promise<RenderedStatement> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: STYLE.margin,
    bufferPages: true,
    info: {
      Title: `MonieNaija wallet statement · ${statement.header.customerName}`,
      Author: 'MonieNaija',
      Subject: `Wallet statement ${statement.header.periodFrom} to ${statement.header.periodTo}`,
      Creator: 'MonieNaija Admin Web',
    },
  });
  doc.registerFont('body', assets.regularFontPath);
  doc.registerFont('bold', assets.boldFontPath);

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = STYLE.margin;
  const contentWidth = PAGE.width - STYLE.margin * 2;
  const bottom = PAGE.height - STYLE.margin - STYLE.footerHeight;
  let pages = 0;
  let firstPage = true;

  const drawHeader = () => {
    pages += 1;
    const top = STYLE.margin;
    if (logo) {
      try {
        doc.image(logo, left, top, { fit: [44, 44] });
      } catch {
        // A corrupt mark must not cost the operator the document; the header text still brands it.
      }
    }
    doc
      .font('bold')
      .fontSize(STYLE.titleSize)
      .fillColor(STYLE.accent)
      .text('MonieNaija', left + 56, top + 2, { lineBreak: false });
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text('Customer wallet statement', left + 56, top + 24, { lineBreak: false });
    doc
      .font('bold')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.ink)
      .text(walletNumberLine(statement.header.walletNumber), left, top + 6, {
        width: contentWidth,
        align: 'right',
        lineBreak: false,
      });
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(
        `${statement.header.currency} wallet · ${statement.header.walletStatus}`,
        left,
        top + 24,
        {
          width: contentWidth,
          align: 'right',
          lineBreak: false,
        },
      );
    doc
      .moveTo(left, top + 52)
      .lineTo(left + contentWidth, top + 52)
      .lineWidth(1)
      .strokeColor(STYLE.accent)
      .stroke();

    // Period and generation stamp: which days this document covers, and when it was produced.
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(
        `Period ${statement.header.periodFrom} to ${statement.header.periodTo} (${LAGOS_TIME_ZONE}) · ` +
          `Generated ${lagosDateTime(statement.header.generatedAt)} (Lagos)`,
        left,
        top + 62,
        { width: contentWidth, lineBreak: false },
      );
    return top + STYLE.headerHeight;
  };

  const drawFooter = () => {
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(
        `MonieNaija · statement ${statementReference(statement.header.statementId)} · ` +
          'figures derive from posted ledger entries only',
        left,
        PAGE.height - STYLE.margin - 20,
        { width: contentWidth - 90, lineBreak: false },
      );
    doc
      .font('bold')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(
        `Page ${pages} of ${mode.pageCount ?? pages}`,
        left + contentWidth - 90,
        PAGE.height - STYLE.margin - 20,
        {
          width: 90,
          align: 'right',
          lineBreak: false,
        },
      );
  };

  const newPage = () => {
    drawFooter();
    doc.addPage();
    return drawHeader();
  };

  let y = drawHeader();

  // ── Customer and balance summary (first page only) ────────────────────────────────────────────
  if (firstPage) {
    firstPage = false;
    doc.font('bold').fontSize(11).fillColor(STYLE.ink).text(statement.header.customerName, left, y);
    /*
     * The wallet's own verified number, directly under the account holder it belongs to. This is the
     * line a support agent or the customer reads back, so it is the full number — never a fragment of
     * the wallet id — and it says so plainly when the record holds none.
     */
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.ink)
      .text(walletNumberLine(statement.header.walletNumber), left, y + 15);
    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(`${statement.header.currency} wallet · ${statement.header.walletStatus}`, left, y + 28);
    y += 48;

    const cards: Array<[string, string]> = [
      [
        'Opening balance',
        moneyOrUnavailable(statement.balances.openingMinor, statement.header.currency),
      ],
      ['Money in', moneyOrUnavailable(statement.balances.creditsMinor, statement.header.currency)],
      ['Money out', moneyOrUnavailable(statement.balances.debitsMinor, statement.header.currency)],
      [
        'Closing balance',
        moneyOrUnavailable(statement.balances.closingMinor, statement.header.currency),
      ],
    ];
    const cardWidth = (contentWidth - 18) / 4;
    cards.forEach((card, index) => {
      const x = left + index * (cardWidth + 6);
      doc.roundedRect(x, y, cardWidth, 44, 4).fillAndStroke(STYLE.accentSoft, STYLE.rule);
      doc
        .font('body')
        .fontSize(STYLE.smallSize)
        .fillColor(STYLE.muted)
        .text(card[0], x + 8, y + 7, { width: cardWidth - 16, lineBreak: false });
      doc
        .font('bold')
        .fontSize(9)
        .fillColor(STYLE.ink)
        .text(fit(doc, card[1], cardWidth - 16), x + 8, y + 21, {
          width: cardWidth - 16,
          lineBreak: false,
        });
    });
    y += 56;

    doc
      .font('body')
      .fontSize(STYLE.smallSize)
      .fillColor(STYLE.muted)
      .text(
        `Ledger-derived balance at generation: ${moneyOrUnavailable(
          statement.balances.currentMinor,
          statement.header.currency,
        )}. Figures are taken from posted ledger entries only; they are not estimates.`,
        left,
        y,
        { width: contentWidth },
      );
    y += 24;
  }

  // ── Activity table ────────────────────────────────────────────────────────────────────────────
  const drawTableHeader = (top: number): number => {
    doc.rect(left, top, contentWidth, 16).fill(STYLE.accentSoft);
    doc.font('bold').fontSize(STYLE.smallSize).fillColor(STYLE.ink);
    let x = left;
    for (const column of COLUMNS) {
      doc.text(column.label, x + 3, top + 4.5, {
        width: column.width - 6,
        align: column.align,
        lineBreak: false,
      });
      x += column.width;
    }
    return top + 18;
  };

  y = drawTableHeader(y);

  if (statement.rows.length === 0) {
    doc
      .font('body')
      .fontSize(STYLE.bodySize)
      .fillColor(STYLE.muted)
      .text(
        statement.balances.openingMinor === null
          ? 'No posted wallet activity in this period. Balances are unavailable for this wallet.'
          : 'No posted wallet activity in this period.',
        left + 3,
        y + 6,
      );
    y += 24;
  }

  const usableWidth = (key: (typeof COLUMNS)[number]['key']): number =>
    COLUMNS.find((column) => column.key === key)!.width - 6;
  const referenceWidth = usableWidth('reference');
  const typeWidth = usableWidth('type');
  const descriptionWidth = usableWidth('description');

  for (const [index, row] of statement.rows.entries()) {
    const cells: Record<(typeof COLUMNS)[number]['key'], string> = {
      date: lagosDateTime(row.postedAt),
      // A journal without a business reference prints an explicit marker; the journal id is never
      // printed as a substitute.
      reference: row.reference?.trim() ? row.reference.trim() : '—',
      // The recorded type, or the honest statement that nothing recorded one. Never inferred from
      // the narration, the reference or the debit/credit column next to it.
      type: row.transactionTypeLabel || TRANSACTION_TYPE_NOT_RECORDED,
      description: row.description ?? '—',
      debit:
        row.signedMinor !== null && row.signedMinor.startsWith('-')
          ? groupedDecimal(row.amountMinor)
          : '',
      credit:
        row.signedMinor !== null && !row.signedMinor.startsWith('-')
          ? groupedDecimal(row.amountMinor)
          : '',
      balance: row.runningMinor === null ? 'Unavailable' : groupedDecimal(row.runningMinor),
    };
    /*
     * The wrapped cells decide the row height, so they are laid out before the page break is
     * evaluated: a row must move to the next page whole, never half-drawn. All three wrapped cells —
     * reference, type and the two-line description — are measured here, and the tallest sizes the row.
     */
    const reference = layoutCellText(doc, cells.reference, referenceWidth);
    const referenceLineHeight = reference.size * CELL_TEXT_TYPE.lineHeightRatio;
    const type = layoutCellText(doc, cells.type, typeWidth);
    const typeLineHeight = type.size * CELL_TEXT_TYPE.lineHeightRatio;
    const description = layoutDescriptionCell(doc, cells.description, descriptionWidth);
    const descriptionLineHeight = description.size * DESCRIPTION_TYPE.lineHeightRatio;
    const rowHeight = Math.max(
      ROW_HEIGHT,
      4 +
        Math.max(
          reference.lines.length * referenceLineHeight,
          type.lines.length * typeLineHeight,
          description.lines.length * descriptionLineHeight,
        ) +
        4,
    );
    if (y + rowHeight > bottom) {
      y = newPage();
      y = drawTableHeader(y);
    }
    if (index % 2 === 1) {
      doc.rect(left, y, contentWidth, rowHeight).fill(STYLE.rowStripe);
    }

    let x = left;
    for (const column of COLUMNS) {
      const raw = cells[column.key];
      const color = raw === 'Unavailable' ? STYLE.muted : STYLE.ink;
      if (column.key === 'reference' || column.key === 'type' || column.key === 'description') {
        const cell =
          column.key === 'reference' ? reference : column.key === 'type' ? type : description;
        const lineHeight =
          column.key === 'reference'
            ? referenceLineHeight
            : column.key === 'type'
              ? typeLineHeight
              : descriptionLineHeight;
        const width =
          column.key === 'reference'
            ? referenceWidth
            : column.key === 'type'
              ? typeWidth
              : descriptionWidth;
        // The reference and the type are printed in full; the description is the cell that may be
        // ellipsised, and by then it has already used both of its lines.
        doc.font('body').fontSize(cell.size).fillColor(color);
        cell.lines.forEach((line, lineIndex) => {
          doc.text(line, x + 3, y + 4 + lineIndex * lineHeight, {
            width,
            align: column.align,
            lineBreak: false,
            ellipsis: false,
          });
        });
      } else {
        doc.font('body').fontSize(STYLE.bodySize).fillColor(color);
        doc.text(fit(doc, raw, column.width - 6), x + 3, y + 4, {
          width: column.width - 6,
          align: column.align,
          lineBreak: false,
          ellipsis: false,
        });
      }
      x += column.width;
    }
    doc
      .moveTo(left, y + rowHeight)
      .lineTo(left + contentWidth, y + rowHeight)
      .lineWidth(0.4)
      .strokeColor(STYLE.rule)
      .stroke();
    y += rowHeight;
  }

  if (statement.rows.length > 0) {
    /*
     * One sentence under the table, so a reader knows what the Type column is and what
     * "Type not recorded." means without a key: it is what the posting operation recorded, not an
     * interpretation of the narration.
     */
    doc.font('body').fontSize(6.5).fillColor(STYLE.muted);
    const note =
      'Type is the transaction type recorded by the operation that posted each entry. Where no ' +
      'operation recorded a type, the entry reads "Type not recorded."; it is never inferred from ' +
      'the narration, the reference or the direction.';
    const noteHeight = doc.heightOfString(note, { width: contentWidth });
    if (y + noteHeight + 12 > bottom) y = newPage();
    else y += 8;
    doc.text(note, left, y, { width: contentWidth });
    y += noteHeight + 6;

    if (y + 20 > bottom) y = newPage();
    doc
      .moveTo(left, y + 2)
      .lineTo(left + contentWidth, y + 2)
      .lineWidth(1)
      .strokeColor(STYLE.accent)
      .stroke();
    doc
      .font('bold')
      .fontSize(STYLE.bodySize)
      .fillColor(STYLE.ink)
      .text(
        `Closing balance ${moneyOrUnavailable(statement.balances.closingMinor, statement.header.currency)}`,
        left,
        y + 7,
        { width: contentWidth, align: 'right' },
      );
    y += 26;
  }

  drawFooter();
  doc.end();
  const pdf = await done;
  return { pdf, pageCount: pages };
}

/**
 * A figure the ledger supports is printed exactly. A figure it does not support is printed as
 * "Unavailable" — never `0`, and never an empty cell that reads as zero.
 */
export function moneyOrUnavailable(minor: string | null, currency: string): string {
  return minor === null ? 'Unavailable' : formatMoney(minor, currency);
}

/** Signed rendering used by the on-screen preview, so screen and document use one rule set. */
export function signedOrUnavailable(minor: string | null, currency: string): string {
  return minor === null ? 'Unavailable' : formatSignedMoney(minor, currency);
}
