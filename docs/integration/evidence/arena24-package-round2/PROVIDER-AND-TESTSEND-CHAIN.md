# Provider configuration, Email lifecycle reopen and controlled test-send (N08, N11, N20, N21–N24)

**Scope:** disposable local database and API. The **simulated `console` provider** only. No real provider, no real credential, no real email or SMS was sent. Synthetic destinations only (`n11-synthetic@example.com`, `+2348000000011`).

**Three states are kept separate throughout:**
- *Template activation*: whether a template version is active.
- *Channel enablement*: whether the event channel is on.
- *Provider configuration and actual delivery*: which provider is configured, and whether it is enabled.

## 1. Provider chain, EMAIL, `console`, `enabled: false` (N08, N20)

| Step | Principal | Surface | Exact outcome |
| --- | --- | --- | --- |
| Propose EMAIL `console`, enabled false, `expectedVersion` 0 | SUPER_ADMIN (initiator) | API `POST provider-config/proposals` | Proposal `3d4b8116-f8d2-4cff-b606-c0c85d5da943` created |
| Self-approve | SUPER_ADMIN | API `POST …/approve` | **403** "Only FINANCE_CONTROLLER may approve…" (role refusal) |
| Checker approve | FINANCE_CONTROLLER | API `POST …/approve` | **200** (decision endpoint returns 200) |
| Activate | SUPER_ADMIN (initiator, MFA satisfied) | API `POST …/activate` | **200**, status ACTIVATED; decided by FC identity, activated by SA identity |
| Replay activate | SUPER_ADMIN | API | **409** "Proposal must be APPROVED before activation (current status: ACTIVATED)" |
| Double approve | FINANCE_CONTROLLER | API | **409** |
| Reject after activation | FINANCE_CONTROLLER | API | **409** |
| Reopened overview | SUPER_ADMIN | API read | EMAIL provider `console`, `enabled: false`, lifecycle `CONSOLE_ONLY`, all gates false, no stored credential |

Reopened in the browser (Provider configuration tab): the Email card lists `console (Dev/Test Simulation Only)`. Capture: `assets/n20-provider-email-reopened.png`.

**Not done here:** no real provider was configured, verified or enabled. "Enable Email Provider" was not switched on. Provider enablement and credential custody remain open dependencies.

## 2. Email lifecycle, reopened (N21–N24)

- Round 2 approval `14f0cc88-…` was CONSUMED. The Email template v3 is active, with subject `Funding approved (review round 2)`.
- Browser reopen (Email tab, `customer.funding.approved`): subject and body reload from the server, and the card reads "Active EMAIL: v3 (DB)". Capture: `assets/n23-email-reopened-v3.png`.
- Event read (API): EMAIL channel `enabled: false`, `activeTemplateVersion: 3`. SMS `enabled: true`, `activeTemplateVersion: 2`. Activating an Email template did not enable the Email channel.
- Event-level and channel-enable changes (N17–N19) were **not** driven. Enabling a channel would start Email delivery, which this round does not do.

## 3. Controlled test-send (N11), simulated facilities only

| Probe | Principal | Surface | Exact outcome |
| --- | --- | --- | --- |
| EMAIL test while provider disabled | SUPER_ADMIN | API | **400** `EMAIL_PROVIDER_DISABLED`; nothing dispatched |
| EMAIL test while disabled | SUPER_ADMIN | Browser | Banner now reads "Test-send refused before dispatch; nothing was sent. EMAIL_PROVIDER_DISABLED" (`assets/n11-email-refused-before-dispatch.png`) |
| SMS test on `console` | SUPER_ADMIN | API | **201** `SENT`, provider `console`, providerRef `console-…`, destination masked |
| SMS test on `console` | SUPER_ADMIN | Browser | Banner "Test-Send Status: SENT. Console simulation only; no live provider delivery was confirmed." (`assets/n11-sms-console-sent.png`) |
| SMS test by FINANCE_CONTROLLER | FINANCE_CONTROLLER | API | **403** `FUNCTION_MISSING` |

**Copy defect fixed in this round.** Before the fix, a 400 refusal showed "Test-send outcome not confirmed…", which implied a possible send. A 400/422 refusal now says nothing was sent. Other failures keep the uncertain wording. `apps/admin-web` `tsc --noEmit` exit 0.

## Boundaries

- Console results are simulated. The SMS "SENT" means the simulated console accepted the message, not that a handset received it.
- No delivery-row claim is made for the console test-send; the route is documented as writing no delivery row.
- Browser probe console errors: one 400, which is the expected EMAIL refusal.
