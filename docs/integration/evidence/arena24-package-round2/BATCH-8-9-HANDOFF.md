# Arena 24 batch 8–9 handoff (sanitised)

Branch `arena/2e7ff539-monienaija`. Local commits only. Nothing pushed, merged, granted, or activated. No real messages were sent.

## Revisions (verified this round)

| Item | Revision | Check |
| --- | --- | --- |
| N14 saved-send card (committed earlier) | `3f2261f` | ancestor of HEAD; jsdom 61/61 at HEAD |
| N20 read-only provider proposal review card | `4f97a71` | jest 21/21 |
| Batch 7 harness and evidence | `3e88d11` | — |
| N14 panel capture, acceptance-note correction, walkthrough, harness | `840b1a2` | harness `node --check`; N14 and N14-readonly PASS |
| Overlay (first), CSV regenerated, UAT batch 8–9 | `a993ba7` | `--check` exit 0; 168 rows |

HEAD after this round is `a993ba7`, plus this handoff commit.

## Test-send N14 selector

The "Send notification" test is not a wrong selector. It targets the accessible button in the notification panel, the same control the user presses. The test passes at HEAD. The failing version was an uncommitted draft that is no longer in the working tree. Product wording was not changed.

## Browser evidence (no writes)

- N14 fixture render (SUPER_ADMIN): PASS. The send and preview POSTs were answered by route interception and never reached the API. `writes []`.
- N14 auditor (FINANCE_AUDITOR, real API): PASS. History visible, send unavailable.
- Batch 8 harness modes `captures`, `fa-reopen`, `n20`: PASS (earlier round).

## Limits

- No persisted saved-send record exists locally. Real populated-record reopen is not verified.
- The N14 saved card is shown only in the fixture run. Layout is not compared to an approved frame.
- N03 layout comparison and the focused review and result compositions for N05, N18, N21, N06, N15, N19, N22 and N23 are not done. Their layout stays `partial` or `visual-unverified`.

## Drive

- Superseded and made private (links already shared will not open): `1-B0xkNNwHsnrT4EbASnKuwGMJ0_d0HR9`, `1NvSdw-Bd6xsU7-7rLrF37s1GQh2Pe_xP`.
- Replacement batch 8 captures (md5 checked against the local files): `https://drive.google.com/file/d/1PH_knzlU4AUt80rwMze8fJ4z8kfe9xaV/view?usp=drivesdk`, `https://drive.google.com/file/d/1GerfAsKCmIwo0n2o69PwG4E4ISApnwkc/view?usp=drivesdk`.
- Live index: addendum link added under the live URL. Full literal URL: `https://docs.google.com/document/d/1dj1PiwdZ5hNcnFlZDvtae0HIJ8j8D6_Ad1airkX7RC0/edit?usp=drivesdk`. Verified by re-export: 207 non-blank lines identical to the staged text. Recovery copy (pre-edit duplicate of the live index, not private): `https://docs.google.com/document/d/1aRvdxPXlBUaHE8KXi9aKr5wH__Gu6qLtRg9FotOBpIQ/edit?usp=drivesdk`. Making it private failed with HTTP 403 (inherited permission; the connected account cannot remove it). It duplicates the live index, which is already link-shared. It should be removed by an owner who can remove inherited sharing.
