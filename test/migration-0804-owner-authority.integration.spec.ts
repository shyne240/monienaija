import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

describe('Migration 0804 owner authority (real PostgreSQL)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('ownerAuthority0804');
  }, 60000);
  afterAll(async () => {
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  });

  it('external_operations trigger rejects orphan owner (no customer or agent)', async () => {
    const orphanId = randomUUID();
    const walletId = randomUUID();
    const opId = randomUUID();
    await expect(
      dataSource.query(
        `INSERT INTO external_operations(id,customer_id,wallet_account_id,beneficiary_id,amount_minor,currency,operation_type,status,version,created_at,updated_at)
       VALUES($1,$2,$3,$4,'100','NGN','BANK_TRANSFER','PENDING',1,clock_timestamp(),clock_timestamp())`,
        [opId, orphanId, walletId, randomUUID()],
      ),
    ).rejects.toThrow();
  });

  it('customer_beneficiaries validates ownership: valid customer succeeds, orphan fails', async () => {
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status) VALUES($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED')`,
      [customerId, `it.owner.${Date.now()}.${Math.floor(Math.random() * 1e6)}`],
    );
    // Fixture bank for the governed-directory FK (migration 1785753601400) — test-only
    // directory row; migrations themselves never insert bank records.
    await dataSource.query(
      `INSERT INTO banks(bank_code,bank_name,short_name,nip_supported,status)
       VALUES('BANKA','Migration fixture bank','MIGA',true,'ACTIVE')
       ON CONFLICT (bank_code) DO NOTHING`,
    );
    const benId = randomUUID();
    await dataSource.query(
      `INSERT INTO customer_beneficiaries(id,customer_id,beneficiary_type,display_name,reference,destination_identifier,normalized_destination_identifier,destination_name,destination_institution,nickname,status,verified,version,created_at,updated_at)
       VALUES($1,$2,'BANK_ACCOUNT','Test',$3,'1234567890','1234567890','Test','BANKA','Nick','ACTIVE',true,1,clock_timestamp(),clock_timestamp())`,
      [benId, customerId, `bank-${randomUUID()}`],
    );
    const orphanBen = randomUUID();
    const orphanId2 = randomUUID();
    await expect(
      dataSource.query(
        `INSERT INTO customer_beneficiaries(id,customer_id,beneficiary_type,display_name,reference,destination_identifier,normalized_destination_identifier,destination_name,destination_institution,nickname,status,verified,version,created_at,updated_at)
       VALUES($1,$2,'BANK_ACCOUNT','Orphan',$3,'1234567890','1234567890','Orphan','BANKA','Nick','ACTIVE',true,1,clock_timestamp(),clock_timestamp())`,
        [orphanBen, orphanId2, `bank-${randomUUID()}`],
      ),
    ).rejects.toThrow();
  });

  it('financial_authorizations trigger rejects unbound evidence', async () => {
    const fakeId = randomUUID();
    await expect(
      dataSource.query(
        `INSERT INTO financial_authorizations(id,customer_id,agent_id,session_id,pin_audit_id,wallet_account_id,ledger_account_id,amount_minor,currency,request_hash,principal_type,principal_id,institution)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          fakeId,
          null,
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
          '100',
          'NGN',
          'a'.repeat(64),
          'AGENT',
          randomUUID(),
          null,
        ],
      ),
    ).rejects.toThrow();
  });

  it('wallet_accounts owner_class generalizes correctly', async () => {
    const rows: Array<{ column_name: string }> = await dataSource.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name='wallet_accounts' AND column_name IN ('customer_id','agent_id','owner_class')`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it('migration 0804 remains beneath the shared allowance and the published migration tail', async () => {
    // Published migration tail (newest first). ARENA 22's push chain appends nine identities
    // (2006-2000 follow 1301; 1002/1001 sort between 1100 and 1000), this branch's additive
    // pair 1785753601400/1401 (bank recipient identity + saving preference, identity
    // validation) sits between 2000 and 1301, above the previously published 1300.
    const expectedTail: Array<{ timestamp: string; name: string }> = [
      { timestamp: '1785753602006', name: 'InstallationBindingSecret1785753602006' },
      { timestamp: '1785753602005', name: 'WorkforcePushMessageEvent1785753602005' },
      { timestamp: '1785753602004', name: 'WorkforcePushSendPreviews1785753602004' },
      { timestamp: '1785753602003', name: 'ExpandPushAppScopesAndAudiences1785753602003' },
      { timestamp: '1785753602002', name: 'PushPendingRevocations1785753602002' },
      { timestamp: '1785753602001', name: 'AuthenticationSessionLineage1785753602001' },
      { timestamp: '1785753602000', name: 'BindPushTokenToInstallationSession1785753602000' },
      { timestamp: '1785753601401', name: 'ValidateBankRecipientIdentity1785753601401' },
      {
        timestamp: '1785753601400',
        name: 'BankRecipientIdentityAndSavingPreference1785753601400',
      },
      { timestamp: '1785753601301', name: 'CustomerOneToOneNotifications1785753601301' },
      { timestamp: '1785753601300', name: 'SharedCustomerDailyOutboundAllowance1785753601300' },
      { timestamp: '1785753601200', name: 'RevokeRuntimeAuditEventDelete1785753601200' },
      { timestamp: '1785753601100', name: 'RewardRuleProposalLinks1785753601100' },
      { timestamp: '1785753601002', name: 'PushNotificationProviderChannel1785753601002' },
      { timestamp: '1785753601001', name: 'CreatePushDeviceTokens1785753601001' },
      { timestamp: '1785753601000', name: 'KycAddressEvidenceAndLifetime1785753601000' },
      { timestamp: '1785753600920', name: 'BankingCredentialProfiles1785753600920' },
      { timestamp: '1785753600910', name: 'SettlementReportReconciliation1785753600910' },
      { timestamp: '1785753600901', name: 'BankToWalletReturnRefunds1785753600901' },
      { timestamp: '1785753600900', name: 'BankToWalletMonnifyJourney1785753600900' },
      {
        timestamp: '1785753600814',
        name: 'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814',
      },
      { timestamp: '1785753600813', name: 'CreatePlatformFundsBankComparisons1785753600813' },
      {
        timestamp: '1785753600812',
        name: 'CustomerRestrictionConfigurationReview1785753600812',
      },
      { timestamp: '1785753600811', name: 'LimitRuleUnlimited1785753600811' },
      { timestamp: '1785753600810', name: 'CustomerTierDefaultClassMappings1785753600810' },
      { timestamp: '1785753600809', name: 'AgentApplicationSubmitterAttribution1785753600809' },
      { timestamp: '1785753600807', name: 'CaptureCustomerFundingScope1785753600807' },
      { timestamp: '1785753600806', name: 'DurableInboundIdentity1785753600806' },
      { timestamp: '1785753600805', name: 'CreateCustomerClasses1785753600805' },
      { timestamp: '1785753600804', name: 'GeneralizeExternalOperationsForAgents1785753600804' },
    ];
    const rows: Array<{ timestamp: string; name: string }> = await dataSource.query(
      `SELECT timestamp::text AS timestamp, name FROM typeorm_migrations ORDER BY timestamp DESC LIMIT ${expectedTail.length}`,
    );
    expect(rows).toEqual(expectedTail);
  });

  it('historical customer financial_authorizations still readable', async () => {
    const rows: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM financial_authorizations`,
    );
    expect(rows[0]).toBeDefined();
  });
});
