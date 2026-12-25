'use strict';
// Local test profile only: a deterministic stand-in for an external bank provider.
//
// It plugs into the same provider boundary a real bank would, so account enquiry, recipients, PIN,
// reservation, dispatch, settlement and release all run through the ordinary application services.
// It never opens a network connection. Bank names are fictional and every answer it gives is kept
// in local_sandbox_bank_transfers, so staff can always tell a simulated transfer from a real one.
//
// The last four digits of the account number choose the outcome:
//   0000  the account does not exist
//   0001  the bank cannot be reached, so the name cannot be checked
//   0002  the transfer is refused by the bank and the money is returned
//   0003  the transfer stays in progress for two minutes, then succeeds
//   anything else succeeds after a few seconds
const { createHash, randomUUID } = require('node:crypto');
const { assertPrivateTestDatabase } = require('./local-wallet-sandbox.cjs');

const PROVIDER_KEY = 'LOCAL_SANDBOX_BANK';
const ENVIRONMENT = 'sandbox';
const BANKS = [
  ['LTB001', 'Cedar Test Bank', 'Cedar'],
  ['LTB002', 'Harbour Test Bank', 'Harbour'],
  ['LTB003', 'Palm Test Bank', 'Palm'],
  ['LTB004', 'Summit Test Bank', 'Summit'],
];
const SETTLES_AFTER_MS = 4_000;
const SLOW_SETTLES_AFTER_MS = 120_000;
const TICK_MS = 2_000;

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const ending = (accountNumber) => accountNumber.slice(-4);
const ok = (value) => ({ ok: true, value });
const refused = (category, code, detail) => ({ ok: false, error: { category, code, detail } });

function createSandboxBankProvider(db) {
  const { capabilitiesOf } = require('../src/banking/banking-provider.registry');
  const read = async (reference) =>
    (
      await db.query(
        `SELECT *, (extract(epoch FROM clock_timestamp()-created_at)*1000)::bigint AS age_ms
           FROM local_sandbox_bank_transfers WHERE operation_reference=$1`,
        [reference],
      )
    )[0];
  return {
    descriptor: {
      key: PROVIDER_KEY,
      displayName: 'Local sandbox bank (simulated, no money moves)',
      environment: ENVIRONMENT,
      capabilities: capabilitiesOf({
        ACCOUNT_NAME_ENQUIRY: true,
        OUTBOUND_TRANSFER_SUBMIT: true,
        TRANSFER_STATUS_ENQUIRY: true,
      }),
      descriptors: [],
    },
    async enquireAccountName(request, context) {
      if (ending(request.accountNumber) === '0001')
        return refused('TRANSPORT', 'SANDBOX_UNREACHABLE', 'Simulated outage');
      const found = ending(request.accountNumber) !== '0000';
      return ok({
        outcome: found ? 'RESOLVED' : 'NOT_FOUND',
        providerBankCode: request.providerBankCode,
        accountNumber: request.accountNumber,
        ...(found ? { accountName: `TEST RECIPIENT ${ending(request.accountNumber)}` } : {}),
        establishesAccountOwnership: false,
        correlationId: context.correlationId,
      });
    },
    async submitOutboundTransfer(request, context) {
      const outcome = { '0002': 'FAILED', '0003': 'SLOW' }[
        ending(request.destinationAccountNumber)
      ];
      // One row per operation reference: a repeated submission can never become a second transfer.
      await db.query(
        `INSERT INTO local_sandbox_bank_transfers
           (operation_reference,amount_minor,currency,bank_code,account_last4,planned_outcome)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (operation_reference) DO NOTHING`,
        [
          request.operationReference,
          request.amountMinor,
          request.currency,
          request.destinationBankCode,
          ending(request.destinationAccountNumber),
          outcome ?? 'SUCCESSFUL',
        ],
      );
      return ok({
        outcome: 'ACCEPTED',
        operationReference: request.operationReference,
        providerReference: 'SANDBOX-' + request.operationReference,
        correlationId: context.correlationId,
      });
    },
    async getTransferStatus(reference, context) {
      const row = await read(reference);
      if (!row)
        return ok({
          outcome: 'NOT_FOUND',
          operationReference: reference,
          correlationId: context.correlationId,
        });
      const wait = row.planned_outcome === 'SLOW' ? SLOW_SETTLES_AFTER_MS : SETTLES_AFTER_MS;
      const outcome =
        Number(row.age_ms) < wait
          ? 'PENDING'
          : row.planned_outcome === 'FAILED'
            ? 'FAILED'
            : 'SUCCESSFUL';
      return ok({
        outcome,
        operationReference: reference,
        providerReference: 'SANDBOX-' + reference,
        amountMinor: String(row.amount_minor),
        currency: row.currency,
        providerStatus: 'SANDBOX_' + outcome,
        correlationId: context.correlationId,
      });
    },
  };
}

// Refuses everything until installBankSandbox has a governed, approved simulated institution.
const authority = {
  authorize: async () => ({ outcome: 'UNAVAILABLE', providerKey: null, environment: null }),
};

/** Provider overrides for the Nest test module. BANKING_ENABLED stays false: Monnify never loads. */
function overrideBankProvider(builder, db) {
  const { BankingProviderRegistry } = require('../src/banking/banking-provider.registry');
  const { BANKING_PROVIDER_KEYS, BANKING_RUNTIME } = require('../src/banking/banking.module');
  const {
    WITHDRAWAL_EXECUTION_AUTHORITY,
  } = require('../src/financial-commitment/withdrawal-execution-authority');
  const registry = new BankingProviderRegistry();
  registry.register(createSandboxBankProvider(db));
  return builder
    .overrideProvider(BankingProviderRegistry)
    .useValue(registry)
    .overrideProvider(WITHDRAWAL_EXECUTION_AUTHORITY)
    .useValue(authority)
    .overrideProvider(BANKING_PROVIDER_KEYS)
    .useValue([PROVIDER_KEY])
    .overrideProvider(BANKING_RUNTIME)
    .useValue({
      enabled: true,
      environment: ENVIRONMENT,
      registeredProviders: [PROVIDER_KEY],
      skippedProviders: [],
    });
}

const principal = (principalId, roles, scopes) => ({
  type: 'OPERATOR',
  principalId,
  sessionId: randomUUID(),
  roles,
  scopes,
  customerAccess: 'NONE',
  agentAccess: 'NONE',
  assuranceLevel: 'MFA',
});
const operations = principal(
  'local-sandbox-operations',
  ['OPERATIONS'],
  ['institution.lifecycle.prepare'],
);
const network = principal(
  'local-sandbox-network',
  ['AGENT_NETWORK_MANAGER'],
  ['institution.enrolment.prepare'],
);
const preparer = principal(
  'local-sandbox-preparer',
  ['FINANCE_PREPARER', 'SUPER_ADMIN'],
  ['institution.attribution.prepare', 'banking.provider.propose'],
);
const controller = principal(
  'local-sandbox-controller',
  ['FINANCE_CONTROLLER'],
  [
    'institution.lifecycle.approve',
    'institution.enrolment.approve',
    'institution.attribution.approve',
    'banking.provider.approve',
    'privileged:approve',
    'privileged:execute',
  ],
);

async function installBankSandbox(app, db) {
  assertPrivateTestDatabase(db);
  const service = (file, name) => app.get(require('../src/' + file)[name], { strict: false });
  const approvals = service(
    'authorization/privileged-action-approval.service',
    'PrivilegedActionApprovalService',
  );
  const institutions = service(
    'institution/financial-institution.service',
    'FinancialInstitutionService',
  );
  const governance = service(
    'banking/banking-provider-governance.service',
    'BankingProviderGovernanceService',
  );
  const approve = async (approvalId) => {
    const decision = await approvals.approve({
      principal: controller,
      approvalId,
      comment: 'Local sandbox setup',
    });
    if (!decision.approved) throw new Error('Sandbox approval refused: ' + decision.reason);
  };

  await db.query(`CREATE TABLE IF NOT EXISTS local_sandbox_bank_transfers (
    operation_reference varchar(64) PRIMARY KEY,
    amount_minor bigint NOT NULL,
    currency varchar(3) NOT NULL,
    bank_code varchar(20) NOT NULL,
    account_last4 varchar(4) NOT NULL,
    planned_outcome varchar(16) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
  for (const [code, name, shortName] of BANKS)
    await db.query(
      `INSERT INTO banks(id,bank_code,bank_name,short_name,nip_supported,status)
       VALUES($1,$2,$3,$4,true,'ACTIVE') ON CONFLICT DO NOTHING`,
      [randomUUID(), code, name, shortName],
    );

  const CODE = 'LOCAL_SANDBOX';
  const findInstitution = async () =>
    (await db.query('SELECT id,status FROM financial_institutions WHERE code=$1', [CODE]))[0];
  let institution = await findInstitution();
  if (!institution) {
    const { FinancialInstitutionType } = require('../src/institution/institution.enums');
    const created = await institutions.register({
      reference: 'LOCAL-SANDBOX',
      code: CODE,
      legalName: 'MonieNaija local sandbox (simulated)',
      institutionType: FinancialInstitutionType.PARTNER,
      principal: operations,
    });
    institution = { id: created.id, status: 'PENDING' };
  }
  const institutionId = institution.id;
  if (institution.status !== 'APPROVED') {
    await institutions.recordRegulatoryEvidence({
      institutionId,
      evidenceReference: 'LOCAL-SANDBOX-NOT-A-LICENCE',
      regulatorName: 'None: simulated institution',
      licenceReference: 'LOCAL-SANDBOX',
      principal: operations,
    });
    const change = {
      institutionId,
      targetStatus: 'APPROVED',
      reason: 'Simulated institution for isolated local testing',
    };
    const request = await institutions.requestLifecycleChange({ ...change, principal: operations });
    await approve(request.approvalId);
    await institutions.executeLifecycleChange({
      ...change,
      approvalId: request.approvalId,
      principal: controller,
    });
  }
  const [{ count: configured }] = await db.query(
    `SELECT count(*)::int AS count FROM banking_provider_configuration_versions
      WHERE institution_id=$1 AND provider_key=$2`,
    [institutionId, PROVIDER_KEY],
  );
  if (!configured) {
    const [head] = await db.query(
      'SELECT version FROM banking_provider_configuration_heads WHERE institution_id=$1',
      [institutionId],
    );
    const proposal = await governance.propose(preparer, {
      institutionId,
      requestId: randomUUID(),
      expectedVersion: head?.version ?? 0,
      providerKey: PROVIDER_KEY,
      environment: ENVIRONMENT,
      definition: {
        schemaVersion: 1,
        capabilities: [
          'ACCOUNT_NAME_ENQUIRY',
          'OUTBOUND_TRANSFER_SUBMIT',
          'TRANSFER_STATUS_ENQUIRY',
        ].map((capability) => ({ capability, supported: true, evidence: 'Local simulation' })),
        notes: 'Simulated bank for the isolated test database. No external connection.',
      },
      credentialBundleFingerprint: sha256('local-sandbox-bank-has-no-credentials'),
      routingApproved: true,
      operationalReady: true,
      reason: 'Isolated local testing only',
    });
    await governance.decide(controller, institutionId, proposal.id, true);
  }

  // The application only sends bank transfers for a wallet that belongs to an institution, while its
  // own reserve and settlement accounts belong to none, so neither kind of wallet can complete one
  // yet. Test wallets stay unattributed and are given the simulated institution at these two seams,
  // exactly as the project's wallet-to-bank lifecycle suite does. Enrolled test accounts only.
  const enrolled = async (manager, customerId) =>
    (
      await manager.query('SELECT 1 FROM local_phone_test_accounts WHERE customer_id::text=$1', [
        String(customerId),
      ])
    ).length === 1;
  const enquiry = service(
    'banking/banking-account-enquiry.service',
    'BankingAccountEnquiryService',
  );
  const resolveInstitution = enquiry.resolveInstitutionForCustomer.bind(enquiry);
  enquiry.resolveInstitutionForCustomer = async (customerId, walletId) =>
    (await resolveInstitution(customerId, walletId)) ??
    ((await enrolled(db, customerId)) ? institutionId : null);
  const bridge = service(
    'banking/banking-commitment-bridge.service',
    'BankingCommitmentBridgeService',
  );
  const createIntent = bridge.createDispatchIntentInTransaction.bind(bridge);
  bridge.createDispatchIntentInTransaction = (manager, input) =>
    createIntent(manager, {
      ...input,
      institutionId:
        input.institutionId ?? (input.providerKey === PROVIDER_KEY ? institutionId : null),
    });
  const readiness = service('banking/banking-readiness.service', 'BankingReadinessService');
  authority.authorize = async (manager, input) => {
    const usable =
      input.participantKind !== 'AGENT' &&
      (await enrolled(manager, input.customerId)) &&
      (
        await readiness.capabilityUsable(
          institutionId,
          PROVIDER_KEY,
          ENVIRONMENT,
          'OUTBOUND_TRANSFER_SUBMIT',
        )
      ).usable;
    return usable
      ? { outcome: 'AUTHORIZED', providerKey: PROVIDER_KEY, environment: ENVIRONMENT }
      : { outcome: 'UNAVAILABLE', providerKey: null, environment: null };
  };

  return { startWorker: () => startSandboxBankWorker(app, db) };
}

/**
 * Carries simulated transfers from reservation to outcome.
 *
 * Submission and enquiry are the application's own dispatch worker and outbound service. Settlement
 * and release are the application's own settlement service, which re-checks the outcome with the
 * bank through the ordinary status verifier before any journal is posted.
 */
function startSandboxBankWorker(app, db) {
  const service = (file, name) => app.get(require('../src/' + file)[name], { strict: false });
  const entity = (file, name) => db.getRepository(require('../src/' + file)[name]);
  const { ExternalSettlementService } = require('../src/partner/external-settlement.service');
  const {
    ExternalOperationLifecycleState,
  } = require('../src/partner/external-operation-lifecycle.enums');
  const outbound = service('banking/banking-outbound.service', 'BankingOutboundService');
  const worker = service('banking/banking-dispatch-worker.service', 'BankingDispatchWorker');
  const provider = service('banking/banking-provider.registry', 'BankingProviderRegistry').find(
    PROVIDER_KEY,
  );
  const operations = service('partner/external-operation.service', 'ExternalOperationService');
  const lifecycle = service(
    'partner/external-operation-lifecycle.service',
    'ExternalOperationLifecycleService',
  );
  // Asks the simulated bank again for this exact reference; a stored status is never proof.
  async function verifyWithBank({ operation, requestedAt, correlationId }) {
    const [record] = await db.query(
      `SELECT operation_reference FROM banking_outbound_operations
        WHERE external_operation_id=$1 AND provider_key=$2`,
      [operation.externalOperationId, PROVIDER_KEY],
    );
    const answer = record
      ? await provider.getTransferStatus(record.operation_reference, { correlationId })
      : null;
    const outcome = answer?.ok ? answer.value.outcome : 'UNKNOWN';
    return {
      state: { SUCCESSFUL: 'VERIFIED_SETTLED', FAILED: 'VERIFIED_REJECTED' }[outcome] ?? 'UNKNOWN',
      providerStatus: answer?.value?.providerStatus ?? null,
      providerReferenceHash: answer?.value?.providerReference
        ? sha256(answer.value.providerReference)
        : null,
      observedAt: requestedAt,
      reasonCode: null,
    };
  }
  // Same service the application composes, with the partner connection marked open for this loop
  // only. The application's own copy, and its A6_PARTNER_ENABLED=false setting, are untouched.
  const settlement = new ExternalSettlementService(
    entity('partner/external-settlement.entity', 'ExternalSettlement'),
    entity('partner/external-suspense-entry.entity', 'ExternalSuspenseEntry'),
    db,
    service('ledger/ledger.service', 'LedgerService'),
    service('payment/settlement-account.service', 'SettlementAccountService'),
    operations,
    service('operations/idempotency.service', 'IdempotencyService'),
    service('operations/audit.service', 'AuditService'),
    { getProfile: () => ({ enabled: true }) },
    service('operations/outbox.service', 'OutboxService'),
    { verify: verifyWithBank },
    service('limit-catalog/limit-usage.service', 'LimitUsageService'),
    service('commission/commission.engine', 'CommissionEngine'),
    service(
      'commercial-decision/commercial-decision-snapshot.service',
      'CommercialDecisionSnapshotService',
    ),
    service('commercial-accounting/commercial-accounting.service', 'CommercialAccountingService'),
  );

  async function resolveOutcome(row) {
    const requestContext = {
      requestId: 'local-sandbox-' + row.operation_reference,
      correlationId: row.operation_reference,
      traceId: 'local-sandbox-' + row.operation_reference,
    };
    const reference = row.provider_transaction_reference;
    let current = await operations.get(row.external_operation_id);
    if (current.lifecycleState !== ExternalOperationLifecycleState.PENDING_VERIFICATION) {
      const attempt = await lifecycle.beginAttempt(
        row.external_operation_id,
        'local-sandbox-attempt-' + row.operation_reference,
        requestContext,
      );
      await operations.recordProviderReference({
        externalOperationId: row.external_operation_id,
        partnerKey: 'NIBSS_NIP',
        referenceType: 'TRANSACTION',
        referenceValue: reference,
        namespace: 'nibss.nip',
        source: 'STATUS_QUERY',
        requestContext,
      });
      current = await lifecycle.transition({
        externalOperationId: row.external_operation_id,
        expectedVersion: attempt.version,
        nextState: ExternalOperationLifecycleState.PENDING_VERIFICATION,
        idempotencyKey: 'local-sandbox-pending-' + row.operation_reference,
        requestContext,
      });
    }
    if (row.state === 'SUCCESSFUL')
      await settlement.settleVerifiedOutcome({
        externalOperationId: row.external_operation_id,
        expectedVersion: current.version,
        decision: 'SETTLE',
        evidence: {
          referenceType: 'TRANSACTION',
          referenceValue: reference,
          namespace: 'nibss.nip',
          source: 'STATUS_QUERY',
          observedAt: new Date(),
        },
        requestContext,
      });
    else
      await settlement.releaseReservedWithdrawal({
        externalOperationId: row.external_operation_id,
        expectedVersion: current.version,
        requestContext,
      });
  }

  let active = null;
  const reported = new Set();
  async function runOnce() {
    await worker.tick();
    const rows = await db.query(
      `SELECT o.id,o.state,o.operation_reference,o.external_operation_id,
              o.provider_transaction_reference
         FROM banking_outbound_operations o
         JOIN financial_commitments c ON c.external_operation_id=o.external_operation_id
        WHERE o.provider_key=$1 AND c.state='RESERVED'
          AND o.state IN ('PENDING_PROVIDER','PENDING_VERIFICATION','SUCCESSFUL','FAILED')
        ORDER BY o.created_at LIMIT 20`,
      [PROVIDER_KEY],
    );
    for (const row of rows) {
      try {
        if (row.state.startsWith('PENDING_'))
          await outbound.enquire(row.id, row.operation_reference);
        else await resolveOutcome(row);
      } catch (error) {
        if (!reported.has(row.id)) {
          reported.add(row.id);
          console.error('Simulated bank transfer needs attention:', error.message);
        }
      }
    }
  }
  const tick = () => (active ??= runOnce().finally(() => (active = null)));
  const timer = setInterval(() => {
    tick().catch(() => console.error('Simulated bank worker tick failed; it will be retried.'));
  }, TICK_MS);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await active?.catch(() => {});
    },
  };
}

module.exports = { BANKS, PROVIDER_KEY, installBankSandbox, overrideBankProvider };
