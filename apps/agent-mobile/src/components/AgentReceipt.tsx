import React from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import { Card } from './Card';
import { Button } from './Button';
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
const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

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
    .replace(UUID_PATTERN, '[internal id withheld]')
    .replace(NARRATION_AMOUNT_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

export interface AgentReceiptViewModel {
  /** e.g. 'Cash→Wallet Receipt' | 'Cash→Cash Receipt' | 'Wallet→Cash Receipt' */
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
      value: `${formatNairaFromMinor(result.amountMinor)} ${result.currency}`,
    },
    ...(recipientDisplay ? [{ label: 'You credited wallet of', value: recipientDisplay }] : []),
    { label: 'Recipient wallet', value: result.recipientReceivingNumber, selectable: true },
  ];
  if (result.reference) {
    lines.push({ label: 'Transaction reference', value: result.reference, selectable: true });
  }
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Operation id', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'Idempotent replay — this matched an earlier successful submission; a new credit was NOT created.'
    : 'The server has credited the recipient wallet. Keep physical cash receipts per MonieNaija policy.';

  return finalizeReceipt({
    heading: 'Cash→Wallet Receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Cash→Wallet Receipt',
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
  const amountFormatted = `${formatNairaFromMinor(result.principalMinor || result.amountMinor)} ${result.currency}`;
  return [
    'MonieNaija Cash→Cash Claim Locator',
    `6-digit transfer number: ${result.transferNumber}`,
    `Sender phone: ${result.senderPhone}`,
    `Amount: ${amountFormatted}`,
    'Present this sender phone and 6-digit transfer number at a MonieNaija Agent along with the separate one-time secret code and beneficiary OTP verification.',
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
      value: `${formatNairaFromMinor(result.principalMinor || result.amountMinor)} ${result.currency}`,
    },
    ...(typeof result.transferNumber === 'string' && /^[0-9]{6}$/.test(result.transferNumber)
      ? [{ label: '6-digit transfer number', value: result.transferNumber, selectable: true }]
      : []),
    ...(typeof result.senderPhone === 'string' && result.senderPhone.trim().length > 0
      ? [{ label: 'Sender phone', value: result.senderPhone, selectable: true }]
      : []),
    { label: 'Beneficiary phone', value: result.beneficiaryPhone, selectable: true },
  ];
  if (result.feeMinor && result.feeMinor !== '0') {
    lines.push({
      label: 'Fee',
      value: `${formatNairaFromMinor(result.feeMinor)} ${result.currency}`,
    });
  }
  if (result.vatMinor && result.vatMinor !== '0') {
    lines.push({
      label: 'VAT',
      value: `${formatNairaFromMinor(result.vatMinor)} ${result.currency}`,
    });
  }
  if (result.totalMinor && result.totalMinor !== (result.principalMinor || result.amountMinor)) {
    lines.push({
      label: 'Total debited',
      value: `${formatNairaFromMinor(result.totalMinor)} ${result.currency}`,
    });
  }
  if (result.reference) {
    lines.push({ label: 'Transaction reference', value: result.reference, selectable: true });
  }
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Operation id', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'Idempotent replay — this matched an earlier successful submission; a new transfer was NOT created.'
    : 'Funds are reserved. An eligible claim can credit the beneficiary Customer wallet or the claiming Agent’s NGN float for cash payout; physical cash handover is separate from this ledger settlement.';

  return finalizeReceipt({
    heading: 'Cash→Cash Receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Cash→Cash Receipt',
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
      value: `${formatNairaFromMinor(result.amountMinor)} ${result.currency}`,
    },
    ...(customerDisplay ? [{ label: 'Customer', value: customerDisplay }] : []),
    ...(customerReceivingNumber
      ? [{ label: 'Customer wallet', value: customerReceivingNumber, selectable: true }]
      : []),
  ];
  if (result.reference) {
    lines.push({ label: 'Transaction reference', value: result.reference, selectable: true });
  }
  if (result.createdAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(result.createdAt) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Operation id', value: result.correlationId, selectable: true });
  }

  const note = replayed
    ? 'Idempotent replay — this matched an earlier successful submission; no new debit was created.'
    : 'The customer wallet was debited and your Agent float credited. Physical cash was handed over outside the ledger.';

  return finalizeReceipt({
    heading: 'Wallet→Cash Receipt',
    stateLabel: replayed ? 'REPLAYED' : result.status,
    stateTone: replayed ? 'info' : 'success',
    lines,
    footerNote: note,
    shareText: buildShareText(
      'Wallet→Cash Receipt',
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
  const heading = cashPayout ? 'Cash→Cash Cash Payout Receipt' : 'Cash→Cash Claim Receipt';
  const lines: AgentReceiptLine[] = [
    {
      label: cashPayout ? 'Amount credited to Agent float' : 'Amount credited to Customer wallet',
      value: `${formatNairaFromMinor(result.principalMinor || result.amountMinor)} ${result.currency}`,
    },
    { label: 'Redemption method', value: cashPayout ? 'Agent cash payout' : 'Customer wallet' },
    ...(customerDisplay ? [{ label: 'Beneficiary', value: customerDisplay }] : []),
    {
      label: 'Beneficiary phone',
      value: customerReceivingNumber || result.beneficiaryPhone,
      selectable: true,
    },
  ];
  if (result.reference) {
    lines.push({ label: 'Transaction reference', value: result.reference, selectable: true });
  }
  if (result.claimedAt) {
    lines.push({ label: 'Time', value: formatHistoryTimestamp(String(result.claimedAt)) });
  }
  if (result.correlationId) {
    lines.push({ label: 'Operation id', value: result.correlationId, selectable: true });
  }

  const note = cashPayout
    ? replayed
      ? 'Recovered ledger settlement only. Confirm whether physical cash was already handed over before taking further action; this receipt does not record the handover.'
      : 'Unclaimed liability was debited and the Agent float credited. Physical cash handover is separate from this ledger settlement.'
    : replayed
      ? 'Idempotent replay — this matched an earlier successful claim; no new Customer wallet credit was created.'
      : 'The transfer principal was credited to the beneficiary Customer wallet. No physical cash payout is included in this transaction.';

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
      WALLET_TRANSFER: 'Wallet Transfer',
      CASH_IN: 'Cash→Wallet',
      CASH_OUT: 'Wallet→Cash',
      CASH_TO_CASH: 'Cash→Cash send',
      CASH_TO_CASH_CLAIM:
        item.direction === 'CREDIT' ? 'Cash→Cash cash payout' : 'Cash→Cash wallet redemption',
      AGENT_FUNDING: 'Agent Funding',
      // Float returned to the MonieNaija funding pool, not to a bank account.
      AGENT_DEFUNDING: 'Float returned',
      EXTERNAL_BANK_TRANSFER: 'Transfer to bank',
    }[item.type] ?? item.type;

  const sign = historyDirectionSign(item.direction);
  const lines: AgentReceiptLine[] = [
    { label: 'Amount', value: `${sign}${formatNairaFromMinor(item.amountMinor)} ${item.currency}` },
    { label: 'Type', value: typeLabel },
    {
      label: item.type === 'CASH_TO_CASH_CLAIM' ? 'Processed' : 'Initiated',
      value: formatHistoryTimestamp(item.createdAt),
    },
  ];
  if (item.completedAt) {
    lines.push({ label: 'Completed', value: formatHistoryTimestamp(item.completedAt) });
  }
  if (item.counterparty?.type === 'CUSTOMER') {
    lines.push({
      label: 'Counterparty',
      value: item.counterparty.beneficiaryPhone
        ? `Customer · beneficiary ${item.counterparty.beneficiaryPhone}`
        : 'Customer wallet',
    });
  } else if (item.counterparty?.type === 'AGENT') {
    lines.push({ label: 'Counterparty', value: 'MonieNaija Agent' });
  } else if (item.counterparty?.type === 'AGGREGATOR') {
    lines.push({ label: 'Counterparty', value: 'Aggregator' });
  } else if (item.counterparty?.type === 'WORKFORCE') {
    lines.push({ label: 'Counterparty', value: 'MonieNaija Workforce' });
  }
  if (item.failureMessage) {
    lines.push({ label: 'Status detail', value: item.failureMessage });
  }
  if (item.reference) {
    lines.push({ label: 'Reference', value: item.reference, selectable: true });
  }
  if (item.feeMinor && item.feeMinor !== '0') {
    lines.push({ label: 'Fee', value: `${formatNairaFromMinor(item.feeMinor)} ${item.currency}` });
  }
  if (item.vatMinor && item.vatMinor !== '0') {
    lines.push({ label: 'VAT', value: `${formatNairaFromMinor(item.vatMinor)} ${item.currency}` });
  }
  if (item.commission) {
    lines.push({
      label: 'Commission',
      value: `${formatNairaFromMinor(item.commission.commissionMinor)} ${item.currency}`,
    });
  }
  if (item.narration) {
    // Money in a narration is never trusted: sanitizeNarration() strips both the internal ids and
    // the narration's own (minor-unit-labelled-as-major) amount, so the only amounts on this
    // receipt are the authoritative ones rendered above from server minor units.
    const narration = sanitizeNarration(item.narration);
    if (narration) lines.push({ label: 'Narration', value: narration });
  }

  const footerNote =
    item.type === 'CASH_TO_CASH_CLAIM'
      ? item.direction === 'CREDIT'
        ? 'The claiming Agent float was credited. Physical cash handover is separate from this ledger settlement and is not recorded in this receipt.'
        : 'The beneficiary Customer wallet was credited. No physical cash payout is included in this settlement.'
      : item.type === 'CASH_TO_CASH' && item.status === 'EXPIRED'
        ? 'This Cash→Cash transfer expired before beneficiary redemption.'
        : 'Values are server-recorded entries from your Agent history.';

  return finalizeReceipt({
    heading: `${typeLabel} Receipt`,
    stateLabel: item.status,
    stateTone:
      item.status === 'COMPLETED' || item.status === 'CLAIMED'
        ? 'success'
        : item.status === 'EXPIRED' || item.status === 'FAILED' || item.status === 'REVERSED'
          ? 'warning'
          : 'info',
    lines,
    footerNote,
    shareText: buildShareText(`${typeLabel} Receipt`, item.status, lines, footerNote),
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
    `MonieNaija — Agent Receipt`,
    heading,
    `Status: ${status}`,
    // The internal operation id (correlationId) is support-only on-screen data;
    // it never leaves the device in a share payload. Phone-length digit runs
    // are masked even if a caller built lines by hand.
    ...lines
      .filter((l) => l.label !== 'Operation id')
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

export const AgentReceipt: React.FC<AgentReceiptProps> = ({
  receipt,
  showShare = true,
  testID,
}) => {
  const handleShare = () => {
    void Share.share({ message: receipt.shareText });
  };

  return (
    <View testID={testID ?? 'agent-receipt'}>
      <Card style={styles.card}>
        <Text style={styles.brand}>MonieNaija Agent</Text>
        <Text style={styles.heading} testID="receipt-heading">
          {receipt.heading}
        </Text>
        {/* Board 07 status banner: full-width mint for success, cream while
            pending/info, peach for warning. Status text stays server-verbatim. */}
        <View
          style={[
            styles.stateBanner,
            receipt.stateTone === 'success'
              ? styles.stateSuccess
              : receipt.stateTone === 'warning'
                ? styles.stateWarning
                : styles.stateInfo,
          ]}
          accessibilityLiveRegion="polite"
        >
          {receipt.stateTone === 'success' && (
            <Text
              style={[styles.stateText, styles.stateSuccessText]}
              accessibilityElementsHidden
              importantForAccessibility="no"
            >
              ✓
            </Text>
          )}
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
            {receipt.stateLabel}
          </Text>
        </View>

        {receipt.lines.map((line) => (
          <View style={styles.line} key={`${line.label}:${line.value}`}>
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
      </Card>

      {showShare && (
        <Button
          label="Share receipt"
          variant="primary"
          onPress={handleShare}
          testID="receipt-share"
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: { marginBottom: theme.spacing.md, alignItems: 'stretch' },
  brand: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 2,
    color: brand.green.dark,
    textTransform: 'uppercase',
    marginBottom: 4,
    textAlign: 'center',
  },
  heading: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
    marginBottom: theme.spacing.sm,
  },
  stateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    alignSelf: 'stretch',
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  stateSuccess: { backgroundColor: brand.wash.mint },
  stateWarning: { backgroundColor: brand.wash.peach },
  stateInfo: { backgroundColor: brand.wash.cream },
  stateText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    textAlign: 'center',
    flexShrink: 1,
  },
  stateSuccessText: { color: brand.green.dark },
  stateWarningText: { color: brand.alert.peachInk },
  stateInfoText: { color: brand.alert.amberInk },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  lineLabel: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    flexShrink: 1,
  },
  lineValue: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    flexShrink: 1,
    textAlign: 'right',
  },
  footer: {
    marginTop: theme.spacing.sm,
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
  },
});
