# Arena 3 — Ownership correction (companion to the reconciliation note)

**Status: Agent Mobile implementation is STOPPED in this checkout.**

**Preserved lineage (do not merge, copy, cherry-pick into the original Agent branch, or delete):**

- `ed8c9d829286ba5f280d87f463722ce870a0afcb` — A088 implementation
- `e78582ff27c80b94def2ce8137d5e4e9150a228e` — docs (concurrency handoff, closeout, crosswalk rev 2)
- `3d5a3a06ed039af7f5eaf5b8f03fc65c5857ae1e` — reconciliation note

These three commits form a **separate implementation lineage on `arena/3be49e6b-monienaija`**.
They are **not** the consolidated Arena 3 application and are not integrated into it.

**Ownership:**

- **Arena 3 remains the Agent App implementation owner** (branch `arena/843c38d0-monienaija`).
- **Arena 20 remains the Customer App owner.**

**Corrections:**

1. **This checkout has no Agent push client.** `apps/agent-mobile` here contains zero push code
   (verified: no `*push*` file exists in the app). The Agent push client exists only on the
   Arena 3 branch; nothing here replaces, updates or verifies it.
2. **This checkout's A088 implementation is an alternative, not integrated into Arena 3.** It is
   a different implementation of the same approved product decision (parameterless
   `PendingOperationRecovery` landing vs the Arena 3 `SessionExpiredRecoveryScreen` /
   `usePostSignInRecovery` chain). No file from either side was merged, copied or cherry-picked
   into the other.
3. **The 383-test result does not verify the original 589-test tree.** The green run
   (28 suites / 383 tests at `e78582ff`) covers only this checkout's tree. The original
   44-suite / 589-test result belongs to `a7fb62dc`, which is unavailable in this clone — so the
   original tree remains unverified here, and no equivalence between the two totals or trees is
   claimed.
4. **Original Arena 3 acceptance and external dependencies remain open.** Unchanged by anything
   in this checkout: 32 native/device acceptance items OPEN, 0 passed (DS-1…5, PD-1…7, NM-1…3,
   GN-1…6, A088-1…11); the missing CASH_IN status contract (DEP-1); Firebase/`google-services.
   json`/EAS/deep-link configuration; a physical Android device; APK distribution (prohibited);
   combined-migration lineage; Arena 22 defects DEF-1/DEF-2.

No further implementation or test reruns are requested from this checkout. No push, no merge, no
deployment, no activation. Sanitized document — no tokens, keys, passcodes, connection strings or
personal data; source and diffs remain in the authorized workspace.
