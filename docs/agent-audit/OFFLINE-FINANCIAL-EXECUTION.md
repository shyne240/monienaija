# Agent financial audit: offline execution preparation

Status: **synthetic ledger fixture provisioning authorized solely for read-only Home verification; isolation gate not met. Financial workflows remain unauthorized.** This document is a preparation checklist, not proof of isolation or a complete end-to-end runner. Current workspace cannot create a network namespace (`unshare -n` was denied). Do not use the prior local API or shared database for financial testing. No real accounts, production secrets, providers, notifications, banking or dispatch are permitted.

## Required environment and safety gate

Use an approved disposable Linux VM with all network interfaces disconnected at its hypervisor boundary, or an approved container with `--network none` and no host network namespace, Docker socket, host services, host IPC, proxy, credentials, external volumes or network devices. A VM/container must be provisioned and dependencies installed _before_ disconnection; never install packages during the run. Loopback and Unix sockets remain available: inventory listeners and do not connect to unrelated services, proxy processes or shared sockets. Network policy must cover all processes, including subprocesses and native binaries; prove attempted IPv4, IPv6, DNS and subprocess egress cannot escape from the execution environment. Capture sanitized configuration and independent negative-check results. This mechanism has not been tested here. If it cannot be independently verified, stop.

Provision a dedicated synthetic workspace with Node and repository dependencies already present, embedded PostgreSQL binaries compatible with the host, enough memory, and a non-root user able to run initdb. Do not mount production data, cloud credentials, provider credentials or real notification destinations. Start from a clean, explicitly whitelisted environment; do not inherit `DATABASE_URL`, cloud credentials, proxy variables or provider settings. Confirm the exact revision and `git status` before testing. Preserve normal authentication, role, institution, eligibility, PIN and durable-recovery controls. For native-only journeys, supply an isolated native test device/emulator with genuine secure storage; web volatile storage is not a substitute.

## Existing components

- `scripts/run-isolated-kyc-tests.js` creates a marked disposable socket-only cluster, applies provenance checks, launches Jest with the Node egress guard, and normally stops/removes the cluster. Its Node guard is defense in depth, **not** OS-level containment. `--keep` retains sensitive test state and should not be used for routine execution.
- `test/agent-synthetic-wallet.isolated-pg.test.ts` demonstrates local Agent authentication, wallet creation, balanced synthetic ledger funding and idempotent funding replay. It is **not** a complete Agent UI or transaction workflow and contains a synthetic ledger posting: do not run until the independent OS-level isolation and external-dispatch gates are satisfied.
- `test/support/governed-financial-fixture.ts` provides governed institution, affiliation, customer enrollment, eligible KYC seam and wallet attribution. Inspect its explicit APIs and current authorization requirements before composing a new test. `test/support/cash-out-lifecycle-fixture.ts` supplies a governed desk and test OTP/notification provider. Fixture seams are test-only; never weaken production eligibility or authorization.
- `jest.isolated-agent-audit.config.js` is transpile-only to reduce memory; a separate typecheck is required. Target test paths explicitly to avoid unrelated suites and side effects.

## Prepared command, not permission to execute

Only after isolation verification and within the user's authorization for synthetic fixture provisioning (not financial workflow execution), the existing wallet fixture can be invoked from the repository root. It does not exercise the UI or customer eligibility. Every flag below is required by the fixture; also independently verify all actual providers, workers, outbound transports and applicable feature flags for the revision being run. The explicit list is not a comprehensive kill switch.

```sh
KYC_ISOLATED_CONFIRM_DISPOSABLE=yes KYC_ISOLATED_JEST_PROFILE=agent-audit \
BANKING_ENABLED=false BANKING_DISPATCH_WORKER_ENABLED=false \
BANK_TO_WALLET_ENABLED=false BANK_TO_WALLET_PRODUCTION_ENABLED=false \
BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false NOTIFICATION_WORKER_ENABLED=false \
NOTIFICATION_SMS_PROVIDER=console NOTIFICATION_EMAIL_PROVIDER=none \
CASH_TO_CASH_EXPIRY_WORKER_ENABLED=false NODE_OPTIONS=--max-old-space-size=1100 \
node scripts/run-isolated-kyc-tests.js --runTestsByPath "$PWD/test/agent-synthetic-wallet.isolated-pg.test.ts"
```

The runner exports its own socket path and test database connection, verifies provenance, and runs migrations in a fresh database. Confirm the test uses the in-memory notification override, inspect worker startup and show that no external delivery occurs. Wallet expected results: initial no-wallet, created zero wallet, one balanced synthetic funding journal, identical id on idempotent replay, funded position 150000 minor units, revoked token after logout. This is integration-level evidence only.

## Remaining implementation and checks

Build an isolated application/UI harness that retains the cluster for the browser/native session and provisions eligible governed customers and attributed wallets through the fixture. It does **not** yet exist. Never point a browser at a shared API or assume the integration test has retained its database. For each supported journey, navigate normally; verify authenticated scope, recipient, fee, server-calculated balances, receipt, history, idempotent replay, refusal and recovery, and reconcile both sides of the ledger. Preserve durable-storage refusal on web; run native-only cases on the isolated native environment. Record failures and unassessed states rather than manufacturing success. Banking/provider-dependent flows remain blocked unless a separately approved purely synthetic substitute and contract exist. Never transmit screenshots containing credentials, identifiers, private messages or real personal data.

## Cleanup

Close application and test processes; verify PostgreSQL stopped and the runner removed its own marked temporary cluster. For a crash, inspect runner marker/manifest and process ownership before removing **only** the disposable directory it created; do not delete shared directories or databases. Destroy the disposable VM/container and its synthetic data. Store source in Git and only sanitized evidence in the approved evidence folder. No push, dispatch, merge or deployment is implied.
