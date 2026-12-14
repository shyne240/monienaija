# ARENA 24 — Customer directory → Customer 360 workflow evidence

**Revision tested:** `197b1df` (class-of-service form fix), driven on top of the seeded synthetic
local database. Local commits only; nothing pushed, merged, deployed or activated.

**Mode:** real backend integrated — real API (`scripts/local-dev-api-server.js`), real embedded
PostgreSQL, no route interception. The database was empty of customers until the supported
`scripts/local-dev-seed-compliance-support.js` fixture was run; that fixture created 5 synthetic
customers (`cust-ops-kyc-001`..`005`), 5 compliance/fraud cases and 3 support tickets. This is
disclosed so the "5 customers" count is traceable to a fixture, not to production data.

---

## Workflow exercised (CUSTOMER_SERVICE, real browser)

1. **Directory (C01)** — sign in → Customers → Customers. Returns the 5 synthetic customers from
   real `GET /internal/customers`, with tabs (All/Active/Pending KYC/Suspended/Closed), search,
   status/type/KYC filters, pagination and the empty state. 0 console errors.
2. **Open Customer 360 (C02)** — clicked "Open Customer 360" on Zainab Ibrahim
   (`cust-ops-kyc-003`). Opens in place (no route change) with `<h1>` = the customer's name, badges
   Active / INDIVIDUAL / LEVEL_2 · APPROVED.
3. **Overview** — Profile overview, Verification summary (LEVEL_2 / APPROVED), Readiness (Staff
   activation complete), Class of service, Configuration recovery, Wallet/transactions/
   notifications panels. Restricted/not-configured values are named, never blank or zeroed.
4. **Personal information & contact (C03)** — Personal information, Phones and email, Residential
   and mailing addresses, Supported identity metadata.
5. **Proof of Address & physical verification (C05)** — Access restricted state (metadata not
   requested or displayed) and Physical address verification "Not configured". 0 console errors.

## Defect fixed this round

The class-of-service reassignment form collapsed the target-class select, reason input and submit
button onto one unstyled line inside the card. Added a flex-row layout with labelled controls
(`customer-management.css`, commit `197b1df`). Verified live; 91/91 customer tests pass
(`m1-customer-directory`, `customer-class-assignment`, `customer-360-workspace`,
`batch-01-customer-servicing`).

## Not claimed

Servicing **writes** (status, class switch, notification send) were not driven end to end — real
writes to the persistent backend are forbidden in this sandbox. The read-side and honest
unavailable states were verified; assertion of persisted write results belongs to a governed
environment.

## Coverage tracker + dependency register

- `docs/integration/arena24/FRAME-CONFORMANCE.csv` — all 168 frames, four separate axes
  (layout/interaction, API wiring, browser acceptance + evidence type, remaining dependency).
- `docs/integration/arena24/DEPENDENCY-REGISTER.md` — exact missing contract, affected frames and
  next owner for dependencies #2–#8.
