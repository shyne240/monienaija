# Compact Risk & Compliance and Institutions review (Arena24 lane)

Starting source: e30f711 (Arena 34 integrated, shell focus fix, evidence record). Arena 35 pending, not merged. Arena 34 acceptance open.

## Reviewed (read-only, views mode)

| View | Role | 390px | 1440px |
|---|---|---|---|
| Fraud case lookup (Risk & compliance > Fraud cases) | RISK_FRAUD | No page overflow; heading present; no defect found | No page overflow; no defect found |
| Compliance case lookup | COMPLIANCE | No page overflow; queue selects sit low and scroll normally | No page overflow |
| Institution directory | COMPLIANCE | Defect: Search and Status filters were inline with a 160px minimum each. Placeholder truncated ("Reference, cor"). Status select clipped. | No page overflow; table in local scroller |

## Fix (shared CSS, Arena24-owned component stylesheet)

- `institution-console.css`, inside the existing 720px block: `.mn-inst__filters .mn-field` takes full width. `.mn-field--inline` inside the filters switches to a column with the label above. Desktop keeps the inline row.
- Result at 390px: both filters full width, placeholder complete, status select fits. Evidence: `views-after/` (after) and `views-before/` (before).

## Checks after the fix

- Institution filters round-trip (COMPLIANCE): 6 of 6 at 390 and 1440. Search and Status survive the workspace round-trip.
- Checker correction: the compact workspace return control is labelled "Directory". The desktop label is "Institution directory". The checker now accepts either. The product label is unchanged.
- Role gates (roles mode): COMPLIANCE 5 of 5 at 1440 and 390; RISK_FRAUD 4 of 4 at 1440. Writes observed: 0 in every run.
- Production build (vite build) for admin-web: exit 0.

## Not covered in this review

- Keyboard focus and drawers for Risk & Compliance and Institutions at compact width. The focus mode runs only on Support Inbox.
- Direct-URL refusal states for these routes.
- Real-backend data. Institution list and detail responses are route-intercepted synthetic fixtures (`FX-INST-*`). Fraud and compliance views were checked with the disposable database's own (empty) data.
- The broader admin-shell.css review is still open.

## Labels

- All institution rows in the evidence are synthetic fixtures.
- The views results and screenshots are fixture-labelled where a fixture response was used.
- Browser results are not Arena 34 acceptance.
