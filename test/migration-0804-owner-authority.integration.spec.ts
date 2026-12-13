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
    const rows: Array<{ timestamp: string; name: string }> = await dataSource.query(
      `SELECT timestamp::text AS timestamp, name FROM typeorm_migrations ORDER BY timestamp DESC LIMIT 28`,
    );
    // ARENA 22 appends nine identities after 1301: 1001/1002 (push destinations, provider channel)
    // sort between 1000 and 1100, and 2000-2006 follow 1301. The published tail is asserted in the
    // exact order the chain applies it.
    const expectedTail = [
      ['1785753602006', 'InstallationBindingSecret1785753602006'],
      ['1785753602005', 'WorkforcePushMessageEvent1785753602005'],
      ['1785753602004', 'WorkforcePushSendPreviews1785753602004'],
      ['1785753602003', 'ExpandPushAppScopesAndAudiences1785753602003'],
      ['1785753602002', 'PushPendingRevocations1785753602002'],
      ['1785753602001', 'AuthenticationSessionLineage1785753602001'],
      ['1785753602000', 'BindPushTokenToInstallationSession1785753602000'],
      ['1785753601301', 'CustomerOneToOneNotifications1785753601301'],
      ['1785753601300', 'SharedCustomerDailyOutboundAllowance1785753601300'],
      ['1785753601200', 'RevokeRuntimeAuditEventDelete1785753601200'],
      ['1785753601100', 'RewardRuleProposalLinks1785753601100'],
      ['1785753601002', 'PushNotificationProviderChannel1785753601002'],
      ['1785753601001', 'CreatePushDeviceTokens1785753601001'],
      ['1785753601000', 'KycAddressEvidenceAndLifetime1785753601000'],
    ] as const;
    expectedTail.forEach(([timestamp, name], index) => {
      expect(rows[index]).toEqual({ timestamp, name });
    });
    const expectedTailContinued = [
      ['1785753600920', 'BankingCredentialProfiles1785753600920'],
      ['1785753600910', 'SettlementReportReconciliation1785753600910'],
      ['1785753600901', 'BankToWalletReturnRefunds1785753600901'],
      ['1785753600900', 'BankToWalletMonnifyJourney1785753600900'],
      ['1785753600814', 'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814'],
      ['1785753600813', 'CreatePlatformFundsBankComparisons1785753600813'],
      ['1785753600812', 'CustomerRestrictionConfigurationReview1785753600812'],
      ['1785753600811', 'LimitRuleUnlimited1785753600811'],
      ['1785753600810', 'CustomerTierDefaultClassMappings1785753600810'],
      ['1785753600809', 'AgentApplicationSubmitterAttribution1785753600809'],
      ['1785753600807', 'CaptureCustomerFundingScope1785753600807'],
      ['1785753600806', 'DurableInboundIdentity1785753600806'],
      ['1785753600805', 'CreateCustomerClasses1785753600805'],
      ['1785753600804', 'GeneralizeExternalOperationsForAgents1785753600804'],
    ] as const;
    expectedTailContinued.forEach(([timestamp, name], index) => {
      expect(rows[expectedTail.length + index]).toEqual({ timestamp, name });
    });
  });

  it('historical customer financial_authorizations still readable', async () => {
    const rows: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM financial_authorizations`,
    );
    expect(rows[0]).toBeDefined();
  });
});
