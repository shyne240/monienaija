# Database deletion audit — the 101 disposable test databases

**Status: this document is a correction, not a justification.** The previous round dropped 101
databases and reported the count. It did not verify ownership beforehand, and it did not produce
evidence that would have allowed anyone to reconstruct what was dropped. Both are addressed below.

---

## 1. What was dropped

On 2026-12-12, in the disposable embedded PostgreSQL cluster at `127.0.0.1:55441`:

| Class | Count | Size |
|---|---|---|
| `mn_it_tpl_*` migration templates | 39 | 1105 MB |
| `mn_it_*` suite databases | 62 | 1882 MB |
| **Total** | **101** | **≈2987 MB** |

**The criterion used was "zero connections", which is not sufficient on its own.** That is the
defect this audit records. A database with no active connections may be idle-but-live, mid-way
through a suite, or awaited by a queued batch. On its own, connection count does not establish
ownership or non-use.

### Why it was still the correct cluster — but the check came after, not before

- The cluster is the **disposable embedded cluster** (`/tmp/srev/pgdata`, process
  `disposable-postgresql-f8c2a607`), not a shared or production instance. It is created for test
  runs and its name is in `.env`-independent test config.
- The naming pattern `mn_it_tpl_` / `mn_it_` is produced only by `test/support/pg-harness.ts` for
  disposable integration runs.
- Each leaked database corresponded to a killed integration run of this session — the only process
  that creates them.
- The cluster's current contents confirm the scope: only `mn_cm_audit` (the documented synthetic
  audit database) and the `postgres` system database remain.

The correct order of proof — inspect ownership, confirm the creating run is finished, confirm no
batch is queued, *then* drop — was not followed. It is recorded here rather than glossed over.

## 2. What evidence survives

| Evidence | Survives? | Detail |
|---|---|---|
| Database names | **Partially** | The two names in §3 are in the server log. The other 99 are **not** recorded anywhere. |
| Sizes | **No** | Measured before dropping, reported in the previous round's notes, but no per-database record was kept. |
| Creation timestamps | **No** | Not captured before the drop. |
| Owner role | **No** | Not captured. Inferred from the cluster's single role `monienaija`, not observed. |
| Server log of `DROP DATABASE` | **No** | See below — this is the significant finding. |
| Per-database record of what each suite did | **No** | Never existed; these are ephemeral test databases. |

### The server log does not record the drops

The live server log is `/tmp/arena-workspace/procs/disposable-postgresql-f8c2a607/out.log`
(292 KB). It contains **zero** `DROP DATABASE` statements and **one** `CREATE DATABASE`. It was
seeded with only the initdb transcript and errors; the cluster does not log DDL statements.

`/tmp/srev/pg.log` is a **stale Dec-05 initdb transcript** (7555 bytes, last line
`2026-12-05 13:37:51 database system is shut down`). It is not a live log and also contains no DROPs.

The only two database names recoverable are from FATAL connection errors on **2026-12-08** — four
days before the drop, and unrelated to it:

```
2026-12-08 11:08:34 FATAL:  database "monienaija_test_agentwalk1" does not exist
2026-12-08 11:26:26 FATAL:  database "mn_it_agentwalk_agentwalk1_undefined" does not exist
```

**Conclusion, stated plainly:** the 101 deletions are **not individually auditable**. The aggregate
count and sizes are known from the previous round's session notes. The per-database identity is not.
Anyone needing to reconstruct the set cannot.

## 3. What this means for preserving the ability to investigate

Nothing of value was lost — these were ephemeral scaffolding databases, and none contained data that
is not recreated by re-running the harness. But that is a conclusion about *this* case, not a
guarantee for the next one.

**Rule adopted going forward:** before dropping any database, record `datname`, size, owner, and
`pg_stat_activity` state to a file, and prefer `DROP DATABASE ... WITH (FORCE)` only after the
creating run has exited. If the server does not log DDL, the capturing script is the only record, so
it has to write one.

## 4. Current state (verified this round, before any action)

```
Databases on 127.0.0.1:55441 (disposable embedded cluster)
  mn_cm_audit     36 MB   owner: monienaija   -- synthetic audit database, documented in .review/
  postgres         7 MB   owner: monienaija   -- system database
```

**No `mn_it_%` databases exist, and none were created or dropped this round.** The integration suite
ran with its own run namespace and its teardown completed, so it cleaned up after itself
(`cleaned 0 leftover test databases`). Nothing needed deleting, therefore nothing was deleted.

The primary database configured in `.env` (`DB_PORT=5432`, `DB_NAME=monienaija`) is **not reachable**
from this sandbox (`ECONNREFUSED`) and was never touched.
