# Arena 11B · KYC, cases, support and health

Scope: the operational (Group 3) findings on `arena/5-main-web-integration` at `a5a3b01a4a5861cc6bb31eaaa5af8801ff34edf6`. No changes to Platform Funds, Audit Events, Audit Inspection, authentication, role grants or database migrations. The separate draft PR records the exact tested revision, browser receipts and CI status.

## Operator contract

- **KYC:** A grant to approve is not proof that a customer qualifies. The customer-bound dossier uses the effective policy, trusted evidence and the same tier decision function as the assessment write. Only the exact eligible tier is offered to a dossier reader. Missing, stale or unreadable evidence is not a positive decision. A write-only approver is told to consult an independently authorized evidence source; no dossier access is conferred. The POST still rechecks scope, MFA, current authority and evidence transactionally. An explicit refusal is distinct from an unconfirmed outcome.
- **Cases:** Both creation forms accept an explicit match by customer reference (including customers with no cases), or retain a customer carried in from another workspace. Status choices come from the backend transition table. A confirmed update re-reads the case queue and its counts; the drawer does not derive totals by editing visible rows. Version and category checks remain in the write path.
- **Support:** “No agent linked” is valid. Choosing to link an agent requires a match or contextual target; the ticket receives its UUID, not the search text. When a ticket links both a customer and an agent, *both* targets must be in scope.
- **Target lookup:** The two bounded, non-cacheable reads are `GET /internal/compliance-cases/customer-options?scope=COMPLIANCE|FRAUD&search=…` and `GET /internal/support/agent-options?search=…`. They search displayed business references or an exact UUID and return at most 20 `{id, reference}` pairs plus `hasMore`. Scope is derived from the session, not an institution supplied in the query. No contact search, customer profile, agent directory or workforce directory grant is added.
- **Third-party assignment remains a gap.** `/internal/workforce/directory` is a workforce administration read (`workforce.role.view`); it does not certify case- or ticket-specific assignee eligibility. A caller-specified institution filter is not an authorization boundary. Self-assignment and the existing known-principal-ID flow remain. A future searchable assignee list needs a server-owned eligibility contract, including revalidation on assignment; do not substitute the general directory.
- **System Health:** Readiness describes the coarse diagnostic response. Individual probes can report a reconciliation warning, a backlog, or unmeasured worker liveness at the same time. The summary names exceptions; the table retains their measurement, meaning, source, timestamp and any availability reason. No readiness threshold or worker is changed.

## Repeat the acceptance

1. Use **only a disposable local cluster**. Apply compiled migrations and `scripts/provision-database-roles.js` before/after migration grants and revocations. Use separate ordinary and protected logins for the application, never the fixture owner. Run the 11-role seed only on a fresh database, then the synthetic compliance/support seed. Privately compare ordered credential, role/function and institution assignment snapshots before and after; never include passwords, hashes, OIDC tokens or database connection strings in evidence.
2. Prepare a case-free synthetic customer, an agent, a failed delivery with a matching audit event, a pending outbox and a synthetic reconciliation warning. Use a **separate disposable scope scenario** for A-only staff and known-existing institution B records, with governed enrolments and active agent affiliations. Do not change the reference workforce to pass a test.
3. Build Nest and the Admin Web with `ADMIN_WEB_API_BASE_URL=/api/v1`. Serve `apps/admin-web/dist` with `scripts/b9-real-session-server.cjs`, the loopback egress guard and all external workers/providers off. Use isolated Chromium password sessions, not intercepted browser responses.

| Session | Positive proof | Negative proof |
|---|---|---|
| Compliance | Open dossier; submit and confirm an authorized pending hold. Create non-fraud case by reference; change status and compare fresh queue counts. | Approval disabled with reason; direct approval still refused. No fraud target picker. |
| Risk & Fraud | Create by reference; escalate, then move to Under Review. Compare **unfiltered** cards to the queue GET issued after PATCH. Assign to self. | `ESCALATED → OPEN` not offered; direct illegal or stale-version PATCH refused. No compliance picker or staff directory. |
| Customer Service | Create unlinked ticket and one linked to the selected agent; verify each receipt and self-assign. | Known foreign agent and both mixed-scope customer/agent permutations refused. |
| A-only fixture | A reference match without a directory grant; pick A and revoke the fixture assignment in an independent session. | B not selectable even by exact UUID or explicit B query; stale A write refused; verify zero business rows for refusals. |
| Finance Auditor | Distinguish responsive diagnostics from degraded/unknown components. Open a failed delivery, follow its correlation to **Audit Events**, verify the rendered matching row and open its detail. | Risk & Fraud denied diagnostics, delivery and correlated audit reads. No change to Audit needed. |

Automated regression entry points: `test/{v1-compliance-fraud-kyc-support-workforce,customer-compliance-authorization,v1-staff-account-claim-journey}.integration.spec.ts`; Admin Web `servicing-target-picker`, `workforce-compliance-fraud-support-operational`, `m2-compliance-workspaces`, `m2-support-lifecycle` and `arena6-system-health`. Positive provider evidence in an isolated integration test is not a claim that a live provider was called or an approval succeeded in the offline browser fixture.

### Scheduled policy regression

`publishedVersion` is the governance head, **not** necessarily the policy in force. The queue and dossier report the assessment resolver's effective version at the database clock. The dossier also uses that same snapshot for the tier requirements and decision. At the next policy's start instant the new version applies; at its expiry the system does not fall back to an older version.

The `scheduled tier policies` cases in the staff claim suite publish v1 (BVN **or** NIN) and twelve future versions (BVN **and** NIN) through independent maker/checker sessions. They check the exact start and expiry instants without waiting or changing the wall clock. A verified synthetic BVN must yield `201 APPROVED / LEVEL_1`; an unverified document must yield `409` and no current assessment. Only the external provider transport is simulated in verification; no tier decision or evidence reader is stubbed.

To repeat the CI browser step, use the disposable PostgreSQL integration environment from `.github/workflows/ci.yml`. Serve the Admin Web on port 5173 with `ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:3099` and `ADMIN_WEB_DEV_AUTH_MOCK=false`. With Playwright Chromium installed, run:

```sh
PG_TEST_RUN_ID=kycschedule KYC_SCHEDULE_BROWSER=yes \
NODE_OPTIONS='--require ./test/support/mission-25c-network-guard.cjs' \
npx jest -c jest.integration.config.js --runInBand --runTestsByPath \
  test/v1-staff-account-claim-journey.integration.spec.ts -t 'scheduled tier policies'
```

Chromium restores the suite-issued COMPLIANCE session, inspects the native approval option on both dossiers, makes the refused request directly, and submits the valid decision through the form's confirmation dialog. Screenshots and a redacted `observations.json` are written to `data/validation/kyc-scheduled-policy/` (or `KYC_SCHEDULE_OUT`). CI attaches them to the exact checkout. Without the browser flag the same PostgreSQL regression exercises both POSTs over HTTP.
