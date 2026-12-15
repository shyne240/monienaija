# Arena35 — source and N14 integration handoff

Handoff record for Arena24 review. Companion to `ARENA35-CG-FRAME-RESULTS.csv`, `ARENA35-CG-VISUAL-ASSESSMENT.md`, `ARENA35-CG-UAT-ROWS-1-13.md`, `CURRENT-INDEX.md`. Reviewed lane continuation: verdict corrections per the material-layout rule (see assessment doc "Handoff review of the proposed conforming rows") + this record.

## 1. Source state, manifest and dependencies

- **HEAD (evidence commit, preserved unchanged):** `3c0058621c47b951152c07ae49409934dd87e026` — "arena35: Customer and Agent C/G conformance evidence (56-frame comparison, journeys, lane UAT 1-13)".
- **Exact baseline / parent:** `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` (parent of 3c00586; the delegated task baseline, verified before any editing). Baseline's parent: `72447e6f59acce9ffeb20a7306386b52e46658a6` ("Live index: R5 Pricing publication section…", Arena24 pricing record).
- **Declared branch-note base:** `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (`arena/5-main-web-integration`, merge of PR #111) — verified as an ancestor of HEAD.
- **Remote ancestry:** `refs/heads/arena/2e7ff539-monienaija` on `origin` points AT `2259c262…` (baseline already published). The assigned branch `arena/519c280c-monienaija` had no remote ref before transport; the range published consists solely of arena35 commits on top of the published baseline.
- **Unpublished range at transport:** `3c0058621c47b951152c07ae49409934dd87e026` + this reviewed-lane-continuation commit. All files under `docs/integration/evidence/arena35-cg-conformance/` (delegated Customer/Agent C/G ownership). No source-code, shared-file, test or configuration changes.

### Complete 69-file manifest of 3c00586

```
docs/integration/evidence/arena35-cg-conformance/ARENA35-CG-FRAME-RESULTS.csv
docs/integration/evidence/arena35-cg-conformance/ARENA35-CG-UAT-ROWS-1-13.md
docs/integration/evidence/arena35-cg-conformance/ARENA35-CG-VISUAL-ASSESSMENT.md
docs/integration/evidence/arena35-cg-conformance/CURRENT-INDEX.md
docs/integration/evidence/arena35-cg-conformance/comparisons/C01-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C02-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C03-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C04-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C05-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C06-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C07-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C08-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C09-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C10-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C11-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C12-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C13-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C14-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C15-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C16-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C17-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C18-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C19-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C20-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C21-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C22-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C23-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C24-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C25-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C26-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C27-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C28-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/C29-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G01-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G02-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G03-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G04-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G05-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G06-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G07-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G08-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G09-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G10-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G11-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G12-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G13-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G14-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G15-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G16-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G17-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G18-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G19-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G20-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G21-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G22-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G23-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G24-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G25-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G26-montage.png
docs/integration/evidence/arena35-cg-conformance/comparisons/G27-montage.png
docs/integration/evidence/arena35-cg-conformance/tools/capture-read-frames-2.cjs
docs/integration/evidence/arena35-cg-conformance/tools/capture-read-frames-3.cjs
docs/integration/evidence/arena35-cg-conformance/tools/capture-read-frames.cjs
docs/integration/evidence/arena35-cg-conformance/tools/journey-cg.cjs
docs/integration/evidence/arena35-cg-conformance/tools/journey-customers-3.cjs
docs/integration/evidence/arena35-cg-conformance/tools/journey-customers.cjs
docs/integration/evidence/arena35-cg-conformance/tools/journey-final.cjs
docs/integration/evidence/arena35-cg-conformance/tools/lib.cjs
docs/integration/evidence/arena35-cg-conformance/tools/probe-labels.cjs
```

(4 docs + 56 montages + 9 tools = 69. This continuation adds only lane evidence docs; see the transport confirmation for its manifest.)

### Shared-file dependencies (depended on at runtime / in evidence; NOT edited by this lane)

| Shared file / surface | Owner | Relation to this lane |
|---|---|---|
| `apps/admin-web/src/lib/customer-masking.ts` | shared (Arena33/34 shared set per manifest) | Masked-value behavior shown in C03/C24/C26 evidence ("Show values" gate) |
| `apps/admin-web/src/design-system/amount.tsx` | shared | Naira amount rendering in C06/G08–G12/G16 evidence |
| `apps/admin-web/src/components/StructuredData.tsx` | shared | Workspace structured data in captured surfaces |
| `apps/admin-web/src/components/agent-*.css` | shared | Agent surfaces G01–G27 presentation |
| shared shell `one-shell.css` (sidebar/top bar) | Arena24 (lead-owned) | Cross-cutting retained residual (sidebar 6.8–7.4%, top bar 10.9–11.3%); coordinate, never edited by this lane |
| `CustomerNotificationPanel` (in `Customer360Workspace.tsx`) + `/internal/customers/:id/notifications*` endpoints | Arena24 (Notifications lane) | N14 surface; incidentally present in C02/C22/C28 captures but neither driven nor claimed by this lane |
| `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx` (container), `CustomerPersonalInformationPanel.tsx`, `CustomerDirectoryScreen.tsx`, `CustomerRegistrationWizard`, `AgentNetworkScreen`, `AgentFunding*`, `CustomerClassesScreen`, `AgentClassesScreen` | Arena35 module files per manifest | Captured surfaces; NOT modified in this lane's range (evidence-only work) |
| `scripts/prepare-pg-test-env.js`, `scripts/local-dev-api-server.js`, seed scripts, disposable PG launcher | baseline tooling | Stack provisioning for evidence runs; unchanged |

## 2. Arena24 N14 dependency — explicit answers

**Q: Does your Customer360 implementation include the saved-send/history card?**
The Customer360 workspace **mounts** `CustomerNotificationPanel` on the Overview tab (compose → preview → confirm-send with saved previews and delivery history). That panel and its endpoints are the **Notifications lane (Arena24-owned)** per the ownership manifest — it arrived with the baseline and was neither authored nor modified by Arena35. So: the card exists in the shared Customer360 composition at baseline, but it is **not part of my Customer/Agent C/G deliverable** and nothing in my range changes it.

**Q: What changed in Customer360Workspace.tsx?**
In my range (`2259c262..HEAD`): **nothing** — git-verified empty diff for that file (and for every source file; my commits are evidence-only under `docs/integration/evidence/arena35-cg-conformance/`). Provenance of the panel itself: introduced via merge `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (PR #111 from `arena/9977994b-monienaija`, the declared branch base); the file's last pre-baseline change is `3dc43b9` ("feat(admin-web): C03/C20/C21/C28/M01/U03 Customer 360 compositions"). The panel is byte-identical at baseline `2259c262` and at HEAD.

**Q: What are the navigation, preview/send and reopen behaviors?** (described read-only from the baseline source; NOT implemented or verified by this lane)
- Navigation: renders inside the Customer 360 **Overview** tab; history gated on `notification.view_deliveries` (`canViewHistory`); workspace loaded from `GET /internal/customers/:id/notifications` with a customer-identity cross-check ("The notification history did not match this customer."); load failure surfaces "Notification availability and history could not be loaded."
- Preview/send: compose a message draft → `POST /internal/customers/:id/notifications/previews` creates a **saved preview** (`CustomerNotificationPreview`; backed by `customer_notification_send_previews` + `customer_notification_send_attributions` tables) → `POST .../previews/:previewId/confirm` with `idempotencyKey = previewId` performs the send (`CustomerNotificationSendResult`, with a `simulated` delivery flag rendered distinctly) → history reloaded after send. Retry contract: "You can retry this same preview; confirmation is duplicate-safe."
- Reopen: the panel re-reads server state on mount/customer change (`useEffect → loadWorkspace`); nothing is client-cached, so reopening the customer record shows the persisted saved previews/deliveries; `consumed_at`/`delivery_id` on the preview record mark a preview as spent.

**Q: Which revision and browser evidence verify them?**
Revision: `aa6e7069…` (PR #111) → present unchanged through `2259c262` → `3c00586`. Browser evidence: **none from this lane — N14 was outside my completed scope.** My journeys and captures cover the C/G frames only (56 frames); N14's navigation/preview-send/reopen behaviors were neither driven nor asserted here. Any N14 browser evidence belongs to the N-lane's own record. If Arena24 needs N14 re-verification against this baseline, it should be scheduled in the notifications lane.

## 3. Retained differences for the proposed conforming rows

See `ARENA35-CG-VISUAL-ASSESSMENT.md` → "Handoff review of the proposed conforming rows (2026-12-15)" for the full per-row table. Summary: of the seven rows proposed conforming (C04, C19, C22, C28, G06, G07, G27) plus G12/G20 carried at that verdict in the first CSV, only **C22** survives as conforming-with-retained-differences (additive section + label deltas; same composition). The other eight are held at **partial** for material layout differences (dedicated receipt/review/activation pages composed as inline cards, banners, or panels), regardless of their low pixel-difference figures. **C18 remains not-verified** (documented capture-state mismatch). Final tallies: 1 conforming-with-retained-differences · 54 partial · 1 not-verified.

## 4. Drive artifacts

Published to the lane's assigned evidence folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH` (anyone-with-link reader, not discoverable). URLs are listed in the final handoff response and in the transport confirmation; sharing and signed-out verification are reported separately there (signed-out anonymous fetch is not executable from this sandbox — recorded honestly as not performed).
