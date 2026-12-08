# Audit counts reconciled by menu item

The earlier usability review covered **35 distinct menu items** across the roles whose sidebars
offer them. This note reconciles those counts against what the slice-1 work actually changed, and
restates the rule the count depends on:

> **A screen that rendered is not a completed job.** "Opened" means the screen loaded with real data
> and its controls were read. Only work that was carried out and whose result was confirmed counts as
> *driven*.

The counts below are re-derived from the coverage table in
`docs/audit/usability-review/usability-review.html`, item by item, with the classification argued in
the open rather than inferred from the table's prose.

## Summary

| Bucket | Meaning | Items |
|---|---|---|
| Driven | The job was carried out end to end and the result confirmed | 5 |
| In part | A meaningful part of the job was driven; the deciding step was not | 1 |
| Opened only | The screen rendered with real data; no job was attempted | 21 |
| Blocked | The job could not be attempted: it needs data or a reference that does not exist in this environment | 8 |
| **Total** | | **35** |

Nothing in this slice moves an item between those buckets. Slice 1 changed **where** a commercial
decision is taken, not **whether** the surrounding jobs were exercised.

## Item by item

### Driven (5)

| Menu item | Section | Roles | What was actually driven |
|---|---|---|---|
| Fee rules | Products & pricing | 4 | create → review → submit → checker approve → apply → re-find |
| Commission rules | Products & pricing | 4 | same cycle, including `Apply approved commission` |
| Reward rules | Products & pricing | 4 | same cycle, including `Execute approved change` |
| Approvals | Administration | 1 | commercial approve + apply; funding and ID-gate inspection |
| Customers | Customers & agents | 6 | searched by reference, one result, opened Customer 360 |

The three rule registries and Approvals were **re-driven for this slice** on a disposable database,
not carried over: `docs/integration/evidence/slice1-commercial-queue/slice1-result.json` records the
fee, commission and reward cycles each reaching `CONSUMED` with exactly one rule created, and the
expired and refused paths leaving the record unchanged.

### In part (1)

| Menu item | Section | Roles | Driven | Not driven |
|---|---|---|---|---|
| Agents & network | Customers & agents | 5 | business-name search → drawer → target in funding | No funding instruction was submitted, because it moves money |

### Opened only (21)

Read with real data; no job attempted. These are not counted as completed work.

Dashboard · Dashboard Settings · Customer classes · Agent classes · Support Inbox ·
Institution directory · Reconciliation · Platform funds vs. bank · Monnify credentials · Products ·
Limit catalogue · KYC providers · KYC tier policies · Workforce access · Role governance ·
Notifications · System health · Audit events · Notification operations · Workforce directory ·
Admin recovery

### Blocked (8)

The job could not be attempted at all, because the data or reference it requires does not exist in
this environment. These are absences of *evidence*, not findings about the product.

| Menu item | What it needs |
|---|---|
| Transaction History | a real transaction reference to look up |
| Ledger & reversals | a journal to open; none exist in scope |
| Banking operations | an Institution UUID |
| Limit assignments | an assignment UUID |
| KYC reviews | KYC fixtures; the queue is empty |
| Compliance cases | a case; the queue is empty |
| Fraud cases | a case; the queue is empty |
| Audit inspection | an action id to inspect |

## What slice 1 changes about the Approvals row specifically

Approvals stays **driven**, and its description is now more precise than it was:

- **Before:** "Driven: commercial cycle (approve + apply) and the funding/ID-gate inspection." The
  commercial cycle was real, but the page presented four co-equal surfaces, so "approve + apply" was
  spread across two of them and the funding/ID-gate reading was of a *sibling workflow*, not of the
  commercial path.
- **After:** the commercial cycle is driven **on one card**, for all three rule types, and the page
  states what it decides. Funding, notification governance, the known-reference path and recovery
  are now labelled routes rather than co-equal decision surfaces — and each was confirmed reachable
  for `FINANCE_CONTROLLER` (check Q8), which is what keeps them from being a casualty of the tidy-up.

The other 34 items are untouched by this slice. In particular, no item moved from *opened only* to
*driven* because the Approvals page got easier to read: the jobs behind those screens were not
attempted, and this slice does not attempt them.
