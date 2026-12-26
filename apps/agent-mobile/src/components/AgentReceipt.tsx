import React from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import { BrandWordmark } from './BrandWordmark';
import { Button } from './Button';
import { statusWord } from './Kit';
import {
  RECEIPT_PDF_AVAILABLE,
  saveReceiptImage,
  saveReceiptPdf,
  shareReceiptImage,
  shareReceiptPdf,
} from '../services/receipt-image';
import type {
  AgentCashInResult,
  AgentCashOutResult,
  AgentCashToCashClaimResult,
  AgentCashToCashResult,
  AgentHistoryItem,
  SafeCashToCashResult,
} from '../services/agent-api';
import { formatNairaFromMinor } from '../utils/format';
import { maskPhoneLikeDigits } from '../utils/presentation';
import { historyDirectionSign, formatHistoryTimestamp } from './TransactionRow';

const { brand } = theme;

/**
 * Shared Agent receipt renderer (V1-AGENT-MOBILE-06, audit dependency RCP-1).
 *
 * Architecture: authoritative server data → small presentation view-model
 * (never persisted; nothing secret) → one Card + optional text-share via the
 * React-Native core `Share` API (no new dependency, no image export).
 *
 * SECURITY RULES enforced by construction:
 *  - The view-model accepts ONLY safe fields; internal ids (row/journal/
 *    wallet/ledger/customer), PIN/OTP/bearer/transferCode values must
 *    never be assigned (types list no such keys and tests assert absence).
 *  - Cash→Cash display-once transferCode is NEVER part of this model.
 *  - Wallet→Cash PINs and OTPs are NEVER part of this model.
 */

export interface AgentReceiptLine {
  label: string;
  value: string;
  selectable?: boolean;
}

/**
 * Ledger narration is backend-derived free text. Two properties of it must not reach a
 * customer/agent-facing receipt or its share text:
 *
 *  1. Raw internal identifiers. When an Agent App write carries no explicit description the
 *     backend composes e.g.
 *       "Wallet→Cash 150000 NGN from Customer 019201c4-…-5c75254550dc to Agent f6f8f072-…"
 *
 *  2. A WRONG money unit. That same narration interpolates the *minor-unit* amount but labels it
 *     with the currency code, so "150000 NGN" describes a ₦1,500.00 transfer. Read at face value
 *     it claims ₦150,000 — a 100× overstatement on a financial receipt.
 *
 * `sanitizeNarration` therefore drops both the identifier fragments and the narration's own
 * amount/currency fragment. The receipt's `Amount` line already renders the authoritative
 * `amountMinor` / `currency` fields through `formatNairaFromMinor` (correct minor→major
 * conversion), so removing the duplicate narration figure can never lose information — it only
 * removes a figure that could disagree with the server's own amounts.
 *
 * The authoritative `Reference` line is untouched, so the receipt still carries a resolvable,
 * support-quotable transaction reference.
 */
const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * The backend's amount+currency fragment. The number is an unformatted integer (possibly with
 * group separators or a decimal part) immediately followed by a 3-letter currency code, e.g.
 * "150000 NGN" or "500.00 NGN". Anchored on a word boundary and a known currency so a stray
 * integer elsewhere in free text (a phone number, a count) is not eaten.
 */
const NARRATION_AMOUNT_PATTERN = /\b\d[\d,]*(?:\.\d{1,2})?\s+(NGN|USD|GBP|EUR|GHS|KES|ZAR)\b/gi;

export function sanitizeNarration(narration: string): string {
  return narration
    .replace(new RegExp(`\\bCustomer\\s+(${UUID_PATTERN.source})`, 'gi'), 'Customer wallet')
    .replace(new RegExp(`\\bAgent\\s+(${UUID_PATTERN.source})`, 'gi'), 'this Agent')
    .replace(UUID_PATTERN, '')
    .replace(NARRATION_AMOUNT_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

export interface AgentReceiptViewModel {
  /** e.g. 'Cash-in receipt' | 'Send cash receipt' | 'Cash-out receipt' */
  heading: string;
  /** Server-verbatim status, e.g. 'COMPLETED' | 'REPLAYED' | 'UNCLAIMED' */
  stateLabel: string;
  stateTone: 'success' | 'warning' | 'info';
  lines: AgentReceiptLine[];
  footerNote?: string;
  /** Text-only share payload — built ONLY from the same safe lines. */
  shareText: string;
}

/** Cash→Wallet result → receipt (covers C2W-11/RCP-1 integration). */
export function receiptFromCashInResult(
  result: AgentCashInResult,
  recipientDisplay?: string,
): AgentReceiptViewModel {
  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const lines: AgentReceiptLine[] = [
    {
      label: 'Amount credited',
      value: `${formatNairaFromMinor(result.amountMinor)}`,
    },
    ...(recipientDisplay ? [{ label: 'Customer', value: recipientDisplay }] : []),
    { label: 'Customer’s number', value: result.recipientReceivingNumber, selectable: true },
  ];
  const reference = result.number ?? result.reference;
  if (reference) lines.push({ label: 'Reference', value: reference, selectable: true });
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Tracking number', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'This was already done. Nothing was sent twice.'
    : 'The money is in the customer’s wallet.';

  return finalizeReceipt({
    heading: 'Cash-in receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Cash-in receipt',
      replayed ? 'REPLAYED' : result.status,
      lines,
      note,
    ),
  });
}

/**
 * Builds the safe, secret-free public locator text for handing off / sharing a Cash→Cash
 * transfer locator (`senderPhone` + exact 6-digit `transferNumber`).
 * Returns `null` when legacy initiation responses omit `senderPhone` or `transferNumber`.
 * NEVER includes the secret one-time code or internal UUIDs/hashes. The beneficiary
 * phone is deliberately omitted: locating the transfer does not need it, and private
 * numbers stay out of shareable text (sender phone + transfer number are the public
 * locator contract itself).
 */
export function buildPublicCashToCashLocatorShareText(
  result: AgentCashToCashResult | SafeCashToCashResult,
): string | null {
  if (
    typeof result.transferNumber !== 'string' ||
    !/^[0-9]{6}$/.test(result.transferNumber) ||
    typeof result.senderPhone !== 'string' ||
    result.senderPhone.trim().length === 0
  ) {
    return null;
  }
  const amountFormatted = `${formatNairaFromMinor(result.principalMinor || result.amountMinor)}`;
  return [
    'How to collect your MonieNaija cash',
    `6-digit transfer number: ${result.transferNumber}`,
    `Sender phone: ${result.senderPhone}`,
    `Amount: ${amountFormatted}`,
    'Go to any MonieNaija agent with this number, the sender’s phone number and the secret code. We will also send a code to the receiver’s phone.',
  ].join('\n');
}

/** Cash→Cash result → receipt (C2C-8 / RCP-1 integration). Secret one-time code is NEVER included. */
export function receiptFromCashToCashResult(
  result: AgentCashToCashResult | SafeCashToCashResult,
): AgentReceiptViewModel {
  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const lines: AgentReceiptLine[] = [
    {
      label: 'Amount sent',
      value: `${formatNairaFromMinor(result.principalMinor || result.amountMinor)}`,
    },
    ...(typeof result.transferNumber === 'string' && /^[0-9]{6}$/.test(result.transferNumber)
      ? [{ label: '6-digit transfer number', value: result.transferNumber, selectable: true }]
      : []),
    ...(typeof result.senderPhone === 'string' && result.senderPhone.trim().length > 0
      ? [{ label: 'Sender phone', value: result.senderPhone, selectable: true }]
      : []),
    { label: 'Receiver’s phone', value: result.beneficiaryPhone, selectable: true },
  ];
  if (result.feeMinor && result.feeMinor !== '0') {
    lines.push({
      label: 'Fee',
      value: `${formatNairaFromMinor(result.feeMinor)}`,
    });
  }
  if (result.vatMinor && result.vatMinor !== '0') {
    lines.push({
      label: 'VAT',
      value: `${formatNairaFromMinor(result.vatMinor)}`,
    });
  }
  if (result.totalMinor && result.totalMinor !== (result.principalMinor || result.amountMinor)) {
    lines.push({
      label: 'Total collected',
      value: `${formatNairaFromMinor(result.totalMinor)}`,
    });
  }
  // The six-digit transfer number above is the reference people quote.
  if (result.reference && !result.transferNumber) {
    lines.push({ label: 'Reference', value: result.reference, selectable: true });
  }
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Tracking number', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'This was already done. Nothing was sent twice.'
    : 'The money is kept safe until the receiver collects it.';

  return finalizeReceipt({
    heading: 'Send cash receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Send cash receipt',
      replayed ? 'REPLAYED' : result.status,
      lines,
      note,
    ),
  });
}

/** Wallet→Cash result → receipt (V1-AGENT-MOBILE-08 / W2C-8). PINs and OTP are NEVER included. */
export function receiptFromCashOutResult(
  result: AgentCashOutResult,
  customerDisplay?: string,
  customerReceivingNumber?: string,
): AgentReceiptViewModel {
  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const lines: AgentReceiptLine[] = [
    {
      label: 'Amount cashed out',
      value: `${formatNairaFromMinor(result.amountMinor)}`,
    },
    ...(customerDisplay ? [{ label: 'Customer', value: customerDisplay }] : []),
    ...(customerReceivingNumber
      ? [{ label: 'Customer’s number', value: customerReceivingNumber, selectable: true }]
      : []),
  ];
  const reference = result.number ?? result.reference;
  if (reference) lines.push({ label: 'Reference', value: reference, selectable: true });
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Tracking number', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'This was already done. Do not pay the customer twice.'
    : 'The money left the customer’s wallet and was added to your float.';

  return finalizeReceipt({
    heading: 'Cash-out receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Cash-out receipt',
      replayed ? 'REPLAYED' : result.status,
      lines,
      note,
    ),
  });
}

/** Cash→Cash Claim result → receipt (V1-AGENT-MOBILE-09 / CLM-6). transferCode and OTP are NEVER included. */
export function receiptFromCashToCashClaimResult(
  result: AgentCashToCashClaimResult,
  customerDisplay?: string,
  customerReceivingNumber?: string,
): AgentReceiptViewModel {
  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const cashPayout = result.redemptionMethod === 'AGENT_CASH';
  const heading = cashPayout ? 'Cash paid out receipt' : 'Claim cash receipt';
  const lines: AgentReceiptLine[] = [
    {
      label: cashPayout ? 'Added to your float' : 'Paid into the customer’s wallet',
      value: `${formatNairaFromMinor(result.principalMinor || result.amountMinor)}`,
    },
    { label: 'How it was paid', value: cashPayout ? 'Cash' : 'Customer wallet' },
    ...(customerDisplay ? [{ label: 'Receiver', value: customerDisplay }] : []),
    {
      label: 'Receiver’s phone',
      value: customerReceivingNumber || result.beneficiaryPhone,
      selectable: true,
    },
  ];
  if (result.reference) {
    lines.push({ label: 'Reference', value: result.reference, selectable: true });
  }
  if (result.claimedAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(String(result.claimedAt)) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Tracking number', value: result.correlationId, selectable: true });
  }

  const note = cashPayout
    ? replayed
      ? 'Check whether you already gave the cash before you give any.'
      : 'The amount was added to your float. Give the receiver the cash.'
    : replayed
      ? 'This was already done. Nothing was paid twice.'
      : 'The money is in the receiver’s wallet. No cash was given.';

  return finalizeReceipt({
    heading,
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(heading, replayed ? 'REPLAYED' : result.status, lines, note),
  });
}

/** History item → receipt (RCP-5: receipts re-renderable after restart). */
export function receiptFromHistoryItem(item: AgentHistoryItem): AgentReceiptViewModel {
  const typeLabel =
    {
      WALLET_TRANSFER: 'Send money',
      CASH_IN: 'Cash-in',
      CASH_OUT: 'Cash-out',
      CASH_TO_CASH: 'Send cash',
      CASH_TO_CASH_CLAIM: item.direction === 'CREDIT' ? 'Cash paid out' : 'Paid into wallet',
      AGENT_FUNDING: 'Float added',
      // Float returned to the MonieNaija funding pool, not to a bank account.
      AGENT_DEFUNDING: 'Float returned',
      EXTERNAL_BANK_TRANSFER: 'Transfer to bank',
    }[item.type] ?? item.type;

  const sign = historyDirectionSign(item.direction);
  const lines: AgentReceiptLine[] = [
    { label: 'Amount', value: `${sign}${formatNairaFromMinor(item.amountMinor)}` },
    { label: 'Type', value: typeLabel },
    {
      label: item.type === 'CASH_TO_CASH_CLAIM' ? 'Paid' : 'Started',
      value: formatHistoryTimestamp(item.createdAt),
    },
  ];
  if (item.completedAt) {
    lines.push({ label: 'Finished', value: formatHistoryTimestamp(item.completedAt) });
  }
  if (item.counterparty?.type === 'CUSTOMER') {
    lines.push({
      label: 'Customer',
      value:
        item.counterparty.name ??
        (item.counterparty.beneficiaryPhone
          ? `Customer ${item.counterparty.beneficiaryPhone}`
          : 'MonieNaija customer'),
    });
  } else if (item.counterparty?.type === 'AGENT') {
    lines.push({ label: 'With', value: 'MonieNaija agent' });
  } else if (item.counterparty?.type === 'AGGREGATOR') {
    lines.push({ label: 'With', value: 'Your group head' });
  } else if (item.counterparty?.type === 'WORKFORCE') {
    lines.push({ label: 'With', value: 'MonieNaija' });
  }
  if (item.failureMessage) {
    lines.push({ label: 'What happened', value: item.failureMessage });
  }
  if (item.reference) {
    lines.push({ label: 'Reference', value: item.reference, selectable: true });
  }
  if (item.feeMinor && item.feeMinor !== '0') {
    lines.push({ label: 'Fee', value: `${formatNairaFromMinor(item.feeMinor)}` });
  }
  if (item.vatMinor && item.vatMinor !== '0') {
    lines.push({ label: 'VAT', value: `${formatNairaFromMinor(item.vatMinor)}` });
  }
  if (item.commission) {
    lines.push({
      label: 'Commission',
      value: `${formatNairaFromMinor(item.commission.commissionMinor)}`,
    });
  }
  // The system's own description ("Wallet→Cash …") repeats what the receipt already says.
  if (item.narration && !/^(Wallet|Cash)→(Wallet|Cash)\b/.test(item.narration)) {
    // Money in a narration is never trusted: sanitizeNarration() strips both the internal ids and
    // the narration's own (minor-unit-labelled-as-major) amount, so the only amounts on this
    // receipt are the authoritative ones rendered above from server minor units.
    const narration = sanitizeNarration(item.narration);
    if (narration) lines.push({ label: 'Note', value: narration });
  }

  const footerNote =
    item.type === 'CASH_TO_CASH_CLAIM'
      ? item.direction === 'CREDIT'
        ? 'The amount was added to your float for the cash you paid out.'
        : 'The money went into the receiver’s wallet. No cash was given.'
      : item.type === 'CASH_TO_CASH' && item.status === 'EXPIRED'
        ? 'Nobody collected this money in time.'
        : 'Thank you for using MonieNaija.';

  return finalizeReceipt({
    heading: `${typeLabel} receipt`,
    stateLabel: item.status,
    stateTone:
      item.status === 'COMPLETED' || item.status === 'CLAIMED'
        ? 'success'
        : item.status === 'EXPIRED' || item.status === 'FAILED' || item.status === 'REVERSED'
          ? 'warning'
          : 'info',
    lines,
    footerNote,
    shareText: buildShareText(`${typeLabel} receipt`, item.status, lines, footerNote),
  });
}

/**
 * Final share/display safety pass for every receipt model, whichever entry point
 * built it (cash-in/out/send/claim success or history): phone-length digit runs in
 * line values and the footer are masked (`080 *** 0099`), so no screen has to
 * remember to mask before rendering. References, amounts, status and dates are
 * untouched (see maskPhoneLikeDigits). The internal operation id stays visible
 * on-screen for support, but buildShareText drops it from the share payload.
 */
function finalizeReceipt(model: AgentReceiptViewModel): AgentReceiptViewModel {
  return {
    ...model,
    lines: model.lines.map((line) => ({ ...line, value: maskPhoneLikeDigits(line.value) })),
    footerNote: model.footerNote ? maskPhoneLikeDigits(model.footerNote) : model.footerNote,
  };
}

function buildShareText(
  heading: string,
  status: string,
  lines: AgentReceiptLine[],
  note?: string,
): string {
  const parts = [
    'MonieNaija receipt',
    heading,
    `Status: ${receiptStatusWord(status)}`,
    // The internal operation id (correlationId) is support-only on-screen data;
    // it never leaves the device in a share payload. Phone-length digit runs
    // are masked even if a caller built lines by hand.
    ...lines
      .filter((l) => l.label !== 'Tracking number')
      .map((l) => `${l.label}: ${maskPhoneLikeDigits(l.value)}`),
  ];
  if (note) parts.push(maskPhoneLikeDigits(note));
  return parts.join('\n');
}

interface AgentReceiptProps {
  receipt: AgentReceiptViewModel;
  /** Show the text-share action (RN core Share sheet). Default true. */
  showShare?: boolean;
  testID?: string;
}

/** What the receipt calls a server status. */
export function receiptStatusWord(status: string): string {
  const words: Record<string, string> = {
    REPLAYED: 'Already done',
    UNCLAIMED: 'Waiting to be collected',
    CLAIMED: 'Collected',
    COMPLETED: 'Completed',
    POSTED: 'Completed',
  };
  return words[status] ?? statusWord(status);
}

type Action = 'download' | 'share';

/** The receipt as a branded card, with Download and Share under it (A061). */
export const AgentReceipt: React.FC<AgentReceiptProps> = ({
  receipt,
  showShare = true,
  testID,
}) => {
  const card = React.useRef<View>(null);
  const [choosing, setChoosing] = React.useState<Action | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');

  // The tracking number is long and only for support staff, so it is not printed on the receipt.
  const lines = receipt.lines.filter((line) => line.label !== 'Tracking number');
  const reference = receipt.lines.find((line) => line.label === 'Reference')?.value ?? 'receipt';
  const name = `MonieNaija-${reference.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60)}`;

  const run = async (
    action: Action,
    work: (target: React.RefObject<View>, file: string) => Promise<void>,
    done: string,
  ) => {
    setBusy(true);
    setMessage('');
    try {
      await work(card, name);
      setChoosing(null);
      if (action === 'download') setMessage(done);
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : '';
      if (reason === 'CANCELLED') return;
      setMessage(
        reason === 'PHOTO_PERMISSION'
          ? 'Allow MonieNaija to save photos, then try again.'
          : `The receipt could not be ${action === 'download' ? 'saved' : 'shared'}. Try again.`,
      );
    } finally {
      setBusy(false);
    }
  };
  const pick = (action: Action) => {
    setMessage('');
    setChoosing((now) => (now === action ? null : action));
  };

  return (
    <View testID={testID ?? 'agent-receipt'}>
      <View ref={card} collapsable={false} style={styles.paper}>
        <View style={styles.card}>
          <BrandWordmark width={170} />
          <View style={styles.rule} />
          <View style={styles.headingRow}>
            <Text style={styles.heading} testID="receipt-heading">
              {receipt.heading}
            </Text>
            <View
              style={[
                styles.state,
                receipt.stateTone === 'success'
                  ? styles.stateSuccess
                  : receipt.stateTone === 'warning'
                    ? styles.stateWarning
                    : styles.stateInfo,
              ]}
              accessibilityLiveRegion="polite"
            >
              <Text
                style={[
                  styles.stateText,
                  receipt.stateTone === 'success'
                    ? styles.stateSuccessText
                    : receipt.stateTone === 'warning'
                      ? styles.stateWarningText
                      : styles.stateInfoText,
                ]}
                testID="receipt-status"
              >
                {receiptStatusWord(receipt.stateLabel)}
              </Text>
            </View>
          </View>

          {lines.map((line, index) => (
            <View
              style={[styles.line, index > 0 && styles.lineRule]}
              key={`${line.label}:${line.value}`}
            >
              <Text style={styles.lineLabel}>{line.label}</Text>
              <Text
                selectable={line.selectable}
                style={styles.lineValue}
                testID={`receipt-line-${line.label}`}
              >
                {line.value}
              </Text>
            </View>
          ))}

          {receipt.footerNote && (
            <Text style={styles.footer} testID="receipt-footer">
              {receipt.footerNote}
            </Text>
          )}
        </View>
      </View>

      {showShare && (
        <>
          {choosing && (
            <View style={styles.choice} testID="receipt-format">
              <Text style={styles.choiceTitle}>
                {choosing === 'download' ? 'Save as' : 'Share as'}
              </Text>
              <View style={styles.actions}>
                <Button
                  label="Picture"
                  variant="outline"
                  disabled={busy}
                  style={styles.action}
                  testID="receipt-as-image"
                  onPress={() =>
                    void run(
                      choosing,
                      choosing === 'download' ? saveReceiptImage : shareReceiptImage,
                      'Saved to your photos.',
                    )
                  }
                />
                {RECEIPT_PDF_AVAILABLE && (
                  <Button
                    label="PDF"
                    variant="outline"
                    disabled={busy}
                    style={styles.action}
                    testID="receipt-as-pdf"
                    onPress={() =>
                      void run(
                        choosing,
                        choosing === 'download' ? saveReceiptPdf : shareReceiptPdf,
                        'Saved as a PDF.',
                      )
                    }
                  />
                )}
                {choosing === 'share' && (
                  <Button
                    label="Text"
                    variant="outline"
                    disabled={busy}
                    style={styles.action}
                    testID="receipt-as-text"
                    onPress={() => void Share.share({ message: receipt.shareText })}
                  />
                )}
              </View>
            </View>
          )}
          {!!message && (
            <Text style={styles.message} accessibilityLiveRegion="polite" testID="receipt-message">
              {message}
            </Text>
          )}
          <View style={styles.actions}>
            <Button
              label="Download"
              icon="download"
              size="large"
              loading={busy}
              style={styles.action}
              onPress={() => pick('download')}
              testID="receipt-download"
            />
            <Button
              label="Share"
              icon="share"
              size="large"
              loading={busy}
              style={[styles.action, styles.shareButton]}
              onPress={() => pick('share')}
              testID="receipt-share"
            />
          </View>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  paper: { backgroundColor: brand.surface.page, paddingVertical: theme.spacing.xs },
  card: {
    borderWidth: 1,
    borderColor: brand.green.hairline,
    borderRadius: theme.radius.xl,
    backgroundColor: brand.surface.page,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.md,
  },
  rule: {
    height: 1,
    backgroundColor: brand.surface.tileBorder,
    marginVertical: theme.spacing.lg,
  },
  headingRow: { gap: theme.spacing.sm, marginBottom: theme.spacing.sm },
  heading: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  state: {
    alignSelf: 'flex-start',
    borderRadius: theme.radius.pill,
    paddingVertical: 4,
    paddingHorizontal: theme.spacing.md,
  },
  stateSuccess: { backgroundColor: brand.wash.mint },
  stateWarning: { backgroundColor: brand.wash.peach },
  stateInfo: { backgroundColor: brand.wash.cream },
  stateText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
  },
  stateSuccessText: { color: brand.green.dark },
  stateWarningText: { color: brand.alert.peachInk },
  stateInfoText: { color: brand.alert.amberInk },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.md,
  },
  lineRule: { borderTopWidth: 1, borderTopColor: brand.surface.tileBorder },
  lineLabel: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    flexShrink: 1,
  },
  lineValue: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    flexShrink: 1,
    textAlign: 'right',
  },
  footer: {
    marginTop: theme.spacing.md,
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
  },
  choice: { gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  choiceTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
  },
  actions: { flexDirection: 'row', gap: theme.spacing.md },
  action: { flex: 1 },
  shareButton: { backgroundColor: '#C2470A' },
  message: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    marginBottom: theme.spacing.md,
  },
});
