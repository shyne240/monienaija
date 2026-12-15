# N01 Notification administration: rendered comparison (this batch)

Approved render: `N01.png` from the untracked design archive (`proposed/`), 1440x1000. Live: SUPER_ADMIN landing, `assets/n01-live-authenticated-super-admin-1440.png`, same viewport, local HEAD `91d6393` plus the shell CSS in `1e8f2be`.

## Shell (measured, not estimated)

| Element | Approved | Live (authenticated) | Result |
| --- | --- | --- | --- |
| Top-bar border | row 61, `#dee7e0` | row 61, `#dee7e0` | match |
| Icon rail edge | x=64 | x=64 | match |
| Sidebar border | x=267, `#dee7e0` | x=267, `#dee7e0` | match |

Sidebar and top-bar text differ because the live shell shows the global navigation and the signed-in role, not the approved Pricing-only or design-state labels. That is recorded in `SHELL-RECONCILIATION-R4.md` and was not changed here.

## Content (structural deviation)

| Area | Approved N01 | Live implementation | Status |
| --- | --- | --- | --- |
| Tabs | 8: Overview, Events, SMS, Email, Approvals, Providers, Deliveries, Send message | 10: Overview, Event Catalogue & Triggers, SMS Templates, Email Templates, Approvals & Governance, Provider Status, Deliveries & Retries, Customer/Agent/staff messaging, Controlled Test-Send, Provider Configuration | structural deviation; all live tabs are functional and retained |
| Channel summary | three cards: SMS "Console only", EMAIL "Not configured", PUSH "Inactive" | channel and service signal cards with console-only and DB-registry labels | deviation in content and wording |
| Primary actions | "Manage messages" with Event catalogue, SMS templates, Email templates; "Operational work" with Delivery history, Governed providers, Custom messaging scope | "Explore event catalogue", "Review provider status", "Inspect deliveries" links; governance summary panel | deviation |
| Stage explanation | "Configuration stages" callout | "Configuration stages" callout kept, with added governance text | close |
| Breadcrumb and title | Administration / Notification administration | same | match |

## Decision

N01 is `partial`. The rendered comparison exists and records a structural deviation. The live screen keeps every function (ten tabs, including the test-send and provider configuration controls) because removing them would remove working workflows. The approved eight-tab layout is not adopted. Any layout change is an owner decision, not a fix for this comparison.

Historical: the earlier `visual-unverified` label predates this comparison and is withdrawn for N01.
