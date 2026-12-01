import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ARENA 4 Phase 4 — complete migration inventory.
 *
 * The production readiness check now compares the loaded migration inventory with the applied
 * rows, so a skipped EARLIER id fails closed. This test pins the repository side of that contract:
 * the institutional chain is present, identifiers are unique and ordered, and the intentionally
 * absent unfinished Arena 1 identifiers are neither fabricated nor renumbered.
 */
function repositoryMigrations(): Array<{ timestamp: string; name: string; file: string }> {
  return readdirSync(join(__dirname, '..', 'src', 'migrations'))
    .filter((file) => file.endsWith('.ts'))
    .map((file) => {
      const base = file.replace(/\.ts$/, '');
      const separator = base.indexOf('-');
      const timestamp = base.slice(0, separator);
      const name = `${base.slice(separator + 1)}${timestamp}`;
      return { timestamp, name, file };
    })
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

describe('migration inventory', () => {
  const migrations = repositoryMigrations();

  it('contains the complete published institutional chain in order', () => {
    const institutional = [
      '1785753600400',
      '1785753600401',
      '1785753600500',
      '1785753600501',
      '1785753600502',
      '1785753600503',
      '1785753600504',
      '1785753600505',
    ];
    const timestamps = migrations.map((migration) => migration.timestamp);
    for (const timestamp of institutional) expect(timestamps).toContain(timestamp);
    const positions = institutional.map((timestamp) => timestamps.indexOf(timestamp));
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
  });

  it('never renumbers or duplicates a published identifier', () => {
    const timestamps = migrations.map((migration) => migration.timestamp);
    expect(new Set(timestamps).size).toBe(timestamps.length);
    expect(timestamps).toEqual([...timestamps].sort());
  });

  it('adopts the published Arena 2 range and the Arena 1 financial engine range', () => {
    const timestamps = new Set(migrations.map((migration) => migration.timestamp));
    // ARENA 1/Arena 2 consolidation (Stage 3-5): the governed ledger reversal `0117` and the A6/A7
    // financial-engine migrations `0140`-`0146` now ship with their published identifiers. Arena 4's
    // customer credential recovery adds `0402` inside its allocated institutional range. They are all
    // adopted as published and never renumbered or duplicated.
    for (const id of [117, 140, 141, 142, 143, 144, 145, 146, 402]) {
      expect(timestamps.has(`1785753600${id}`)).toBe(true);
    }
    for (const id of [120, 130, 131, 132, 200, 201, 202, 203, 204, 205]) {
      expect(timestamps.has(`1785753600${id}`)).toBe(true);
    }
    // The adjacent published migrations that the supported upgrade path does use remain present.
    expect(timestamps.has('1785753600116')).toBe(true);
    expect(timestamps.has('1785753600118')).toBe(true);
  });

  it('ends at the Arena 9 credential-profile migration after the Banking and settlement identities', () => {
    // The consolidated chain carries both frozen branches: Arena 3D appended 0606-0614 after the
    // banking range, Arena 2C appended 0800-0802 after that, Arena 5 appended 0803–0804 for the
    // dual-lane (customer/agent) A6 financial authorization + external-ops, Arena 1 appended
    // 0805 (customer classes), PR #23 appended 0806 (durable inbound identity) and 0807
    // (captured customer funding scope), this candidate adds 0809 (Agent submitter attribution), PR #33 appended 0813 (Platform Funds vs. Bank Balance).
    // Independent candidates then extend the tail in timestamp order without renumbering: the
    // Monnify Banking journey (0900) and its governed return refunds (0901), Arena 10's
    // settlement-report reconciliation (0910), and Arena 9's governed Monnify Sandbox/Live
    // credential profiles (0920). The head is pinned exactly — a head-only allowance would let a
    // skipped earlier identity pass.
    expect(migrations.at(-1)).toMatchObject({
      timestamp: '1785753600920',
      name: 'BankingCredentialProfiles1785753600920',
    });
    expect(migrations.at(-2)).toMatchObject({
      timestamp: '1785753600910',
      name: 'SettlementReportReconciliation1785753600910',
    });
    expect(migrations.at(-3)).toMatchObject({
      timestamp: '1785753600901',
      name: 'BankToWalletReturnRefunds1785753600901',
    });
    expect(migrations.at(-4)).toMatchObject({
      timestamp: '1785753600900',
      name: 'BankToWalletMonnifyJourney1785753600900',
    });
    expect(migrations.at(-5)).toMatchObject({
      timestamp: '1785753600813',
      name: 'CreatePlatformFundsBankComparisons1785753600813',
    });
    expect(migrations.at(-6)).toMatchObject({
      timestamp: '1785753600812',
      name: 'CustomerRestrictionConfigurationReview1785753600812',
    });
    expect(migrations.at(-7)).toMatchObject({
      timestamp: '1785753600811',
      name: 'LimitRuleUnlimited1785753600811',
    });
    expect(migrations.at(-8)).toMatchObject({
      timestamp: '1785753600810',
      name: 'CustomerTierDefaultClassMappings1785753600810',
    });
    expect(migrations.at(-9)).toMatchObject({
      timestamp: '1785753600809',
      name: 'AgentApplicationSubmitterAttribution1785753600809',
    });
    expect(migrations.at(-10)).toMatchObject({
      timestamp: '1785753600807',
      name: 'CaptureCustomerFundingScope1785753600807',
    });
    expect(migrations.at(-11)).toMatchObject({
      timestamp: '1785753600806',
      name: 'DurableInboundIdentity1785753600806',
    });
    expect(migrations.length).toBe(180);
  });

  it('orders the adopted Arena 2 evidence migrations before the institutional chain', () => {
    const timestamps = migrations.map((migration) => migration.timestamp);
    const arena2 = [
      '1785753600205',
      '1785753600400',
      '1785753600503',
      '1785753600504',
      '1785753600505',
    ];
    const positions = arena2.map((timestamp) => timestamps.indexOf(timestamp));
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
    // A newly adopted lower-numbered migration must never be inserted after a higher published
    // one in file order: the supported upgrade applies them in timestamp order.
    expect(timestamps).toEqual([...timestamps].sort());
  });
});
