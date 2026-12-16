# Closeout publication record

**Branch** `arena/843c38d0-monienaija` · **HEAD** `4185e270` · **preserved** `f62e0286`
Published 2026-12-05. Nothing pushed, merged, deployed or distributed as an APK.

## Folder

`https://drive.google.com/drive/folders/19qRZyE02N4afu6yoioHzfQb-P5-eKil3`

## Permission state — checked, then granted

Before publication the folder carried **one** permission: `user`, owner `limbapps@gmail.com`.
No `anyone` or `domain` entry existed, so a bare URL would have resolved **only for the owner**.

A link-share permission was then created and re-read. Final state, **two** permissions:

| id | type | role | discovery |
|---|---|---|---|
| `anyoneWithLink` | `anyone` | `reader` | off |
| `11318994863507539884` | `user` (owner) | `owner` | — |

**What this establishes:** the API confirms a permission exists that grants any holder of the link
reader access. **What this does not establish:** that anyone has actually opened a URL while signed
out. No such check was performed; there is no browser session here that is signed out of Google.
Treat the links as *shareable*, not as *verified-public*.

Note that `drive.google.com/file/d/…` links routinely render a Google interstitial for signed-out
visitors, with a "request access" button if the permission is missing or the file is over quota.
The second is worth knowing: this account's storage is a consumer account and the round-15 upload
was large.

## Contents (12 objects, all verified by re-listing the folder)

### Documents
- `CLOSEOUT-README.md` — 5068 B — `1PuSQdZqHydV9JXVZ5ZCGS6hBaFablQK7`
- `FRAME-RECONCILIATION-A001-A090.md` — 14957 B — `18kIkD0lq_emia1HJGq-nwMvznA9bemeW`
- `A088-CLOSEOUT.md` — 3563 B — `1wRpnLO8V96dXdgK2OdoFyxwewpIhd-9Z`
- `NATIVE-ANDROID-ACCEPTANCE.md` — 7204 B — `1WmnT13F_YDcz5k70TSE40BLK-cAyBOrx`

### Captures
- `A004-signin-validation.png` — 92955 B — `1g0HfYSiZ_QBoVmKIS_w52uMtxAlArc1q`
- `A005-signin-refused.png` — 91108 B — `1k9Sf0kdo0eQVslBOFqUts_TapGdjwm6x`
- `A061-receipt-CANCELLED-send.png` — 82094 B — `1lBO3dTzmyZoiV-iiWvgT_96Xeqr1_4TH`
- `A063-account-logout-control.png` — 160701 B — `1e564WbPK2Z2pAF2BH4a9Ompy4pdjLBlq`
- `A064-signed-out-after-logout.png` — 86978 B — `1MRA66S0DdTJm6-E8wQeR_thKZkZRUOOZ`
- `A075-support-ticket-detail-SYNTHETIC-DATA.png` — 113083 B — `1VnswsLGlMoP-0QjrsSNdT4Mxgcu0vUxR`
- `A076-support-list-SYNTHETIC-DATA.png` — 114614 B — `1Zg4F6XP7v1bnO4FHJW1ikzwhmPFrLQex`
- `A089-support-empty-SYNTHETIC-AGENT.png` — 100847 B — `135iWXLAyEouVYhOcts_CF990gQJEpJuJ`

The four filenames carrying `SYNTHETIC` are labelled in the name itself, not only in a description,
so the label survives download, re-upload and screenshot.

## Secret check before upload

The four documents were grepped for `passcode`, `password`, fixture credentials, the Postgres port,
the API port, `DATABASE_URL`, `jwt`, `service_role` and `token`. Three hits, all benign: two prose
uses of "token" in `A088-CLOSEOUT.md` and `NATIVE-ANDROID-ACCEPTANCE.md`, and "passcode" in a
native-check description. **No credential, port, host or key is present in any uploaded file.**

## Superseded round-15 folder

`https://drive.google.com/drive/folders/1M2d92B07ZSXW9FH0LNsD5GAz5CnWzwZ3` — 26 files, still
owner-only (`1` permission). It was **not** re-shared and **not** modified. Its contents remain
valid; this folder adds the four documents and the eight captures that close the round.
