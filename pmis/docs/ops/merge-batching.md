# Merge waves, hot files and restack

The unmerged queue is larger than the merged history, and most carriers
conflict on a handful of hot files. Both problems are settled by rule, in
waves, with no carrier restacked or rewritten without a reason and no side of
a conflict ever dropped.

## Waves: ancestors and priority first, the rename carrier last

Every push starts a full check run, so the queue is checked and merged in
waves of 5 or 10, the most urgent first. Nothing is pushed only to start a
check.

1. Priority first: among changes whose ancestors have merged, priority 1
   fills the first waves; a lower priority waits for its turn.
2. A change stacked on another goes after the change it stacks on, in the
   same wave or a later one, whatever its own priority. No required ancestor
   is ever jumped.
3. The rename carrier (#3497, pmis/ to sham/) merges absolutely last, after
   every carrier still editing inside pmis/. A change stacked on it is
   refused by the planner and restacked on main first.
4. Batch size: 5 when the queue is busy or the changes are large, 10 when it
   is quiet. Do not mix sizes inside one pass.
5. Push only real fixes or assigned work. A merge of the base into a change
   that does not need it re-queues its checks and is not done to make a wave
   look clean.
6. A red check on a head that already ran is reported once with the failing
   job. A cancelled batch is not a failure.
7. Only the final-review step merges, reruns or cancels checks, one wave at a
   time, each carrier on a full green exact head plus audit.

Plan a pass: one change per line, `number priority [number of the change it
stacks on]`. A duplicate, an unknown base, a self-stack or a cycle is a named
error, never a silent reorder.

```
# queue.txt
2140 1
2151 1 2140
1923 2
3497 1
```

```
node pmis/tools/checks/merge-batches.mjs --size 5 --file queue.txt
node pmis/tools/checks/merge-batches.mjs --size 5 --file queue.txt --json
```

The planner reads no repository, starts no check and merges nothing; it only
orders the queue. `--last none` retires the last-carrier rule once the rename
has merged.

## Hot files: decoupled, generated, or resolved without loss

`pmis/tools/checks/hot-files.mjs` is the registry. Every file carriers keep
colliding on has exactly one resolution:

| Kind | Files | Resolution |
| --- | --- | --- |
| Fragment-assembled | `pmis/CHANGELOG.md` | Never edited in a carrier. One fragment per change under `pmis/docs/changelog-fragments/`, assembled at merge by `node pmis/tools/assemble-changelog.mjs`. Editing the assembled file is a violation (`--check` exits 1). |
| Generated | relations map appendix, merged/full-system diagrams | Regenerated at merge by `node pmis/tools/quality/architecture/generate-diagrams.mjs`; the regenerated output wins, hand edits do not. |
| Append-only ledger | migration reservations, identity/db-grants/dead-exports baselines | `merge=union` in `.gitattributes` keeps both sides' rows; the owning check then proves the result (one migration number, one owner). |
| Lockfile | every `package-lock.json` | Regenerated from `package.json` (`npm install --package-lock-only` in its directory); never hand-merged. |
| Serialized | `pmis/contracts/openapi.yaml`, Prisma schema, `app_grants.sql`, JSON baselines | One carrier at a time; resolve keeping both sides' entries (contract version bumped once, every model and REVOKE kept), then re-run the owning check. |

Check a change before pushing, and plan a restack after a merge:

```
git diff --name-only origin/main...HEAD | node pmis/tools/checks/hot-files.mjs --check
node pmis/tools/checks/hot-files.mjs --plan --merging 2140 --file carriers.json
node pmis/tools/checks/hot-files.mjs --self-check
```

`carriers.json` is `[{number, base?, files: [...]}]`. The plan names only the
carriers sharing a hot file with the merging one, plus changes stacked on
them: those restack, resolve by the table above and recheck. Every other
carrier is untouched — no restack, no recheck, no rewrite without a hot-file
reason. `--self-check` runs in CI and proves every registered path exists and
every union ledger carries its `merge=union` driver.
