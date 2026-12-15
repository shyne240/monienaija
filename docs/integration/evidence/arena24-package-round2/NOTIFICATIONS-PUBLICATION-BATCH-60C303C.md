# Notifications publication batch (local revision 60c303c, then N01 consistency)

Scope: N01 acceptance, PUSH wording, N11 evidence separation, N09/N25 sanitised captures. Local commits only. No push, merge, grants, provider or channel activation, or real messages. Read-only browser checks: non-GET requests recorded as zero for every check below.

## 1. Browser checks (normal navigation, read-only)

| Check | SUPER_ADMIN | FINANCE_AUDITOR |
|---|---|---|
| Notifications nav visible | yes | yes |
| Overview: SMS, EMAIL summary cards | CONSOLE_ONLY / CONSOLE_ONLY | CONSOLE_ONLY / CONSOLE_ONLY |
| PUSH card | "Not supported", "Unavailable" | same |
| Manage messages actions | Event catalogue, SMS templates, Email templates | same |
| Operational work actions | Delivery history, Governed providers, Custom messaging scope | same |
| Tabs | Overview, Events, SMS, Email, Approvals, Providers, Deliveries, Send message | same |
| Navigate away (System health), reopen | heading restored, overview matches | same |
| Send message: customer flow, agent/staff/bulk | Customer open; agent, staff, bulk "Not enabled" | same |
| Writes | 0 | 0 |

Sources: `n01_acceptance.cjs` results (scratch), and the PNGs listed in section 4.

## 2. Maker-checker attribution

Raw principal identifiers were visible in the Approvals queue ("Requested By"), in the change inspector, in the governance posture panel and in the audit actor column. In this batch they moved into a labelled Diagnostics disclosure. The visible label is "Recorded actor: current session" or "Recorded actor: another workforce principal". No names were invented. Visible raw principal count after the fix: 0 (`principal_scan.cjs`, read-only). Diagnostics disclosures: 21.

## 3. N11 separation

See `N11-EVIDENCE-SEPARATION.md`. Historical server refusal (EMAIL 400 `EMAIL_PROVIDER_DISABLED`) and current UI-disabled control (FINANCE_AUDITOR, "Submit Controlled SMS Test-Send" disabled) are recorded separately. The UI check does not show a backend refusal.

## 4. Drive uploads (anyone-with-link reader, not discoverable)

Each file uploaded on the first attempt. Permission set to reader, `allow_file_discovery` false.

- N09 Deliveries (SUPER_ADMIN, redacted): `https://drive.google.com/file/d/1zco3Q8LQvfXEdN1FVxbLAOqjZ8W0dyIH/view?usp=drivesdk`
- N25 inspector (SUPER_ADMIN, redacted): `https://drive.google.com/file/d/1xOU_rKYO85SmbA4KePqx2PxD6Hn4od9n/view?usp=drivesdk`
- N01 Approvals (SUPER_ADMIN, redacted): `https://drive.google.com/file/d/1VTh3mm1dEGUaV9A5YvdH8tDEkVdmk48y/view?usp=drivesdk`
- N01 overview after PUSH fix (SUPER_ADMIN): `https://drive.google.com/file/d/1aKne1LPLNLEgp1uorkGYQEDK0XGfU1ft/view?usp=drivesdk`
- N11 Controlled test-send, FINANCE_AUDITOR, UI disabled: `https://drive.google.com/file/d/1mrA1oHEFgrVhQxFXLv1tXtO9jw3NiR9J/view?usp=drivesdk`

Signed-out fetch of the N01 overview link returned HTTP 500, the same as earlier Drive PNG links. Treat these as uploaded, not verified signed out.

## 5. Not in this batch

- Live index in-place update and published totals: not done in this batch.
- Arena 21 reconciliation and the remaining N-frame comparisons: not done in this batch.
- P19 receipt: assigned to Arena 33; not executed here.
