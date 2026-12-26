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

## Registered sequence and duplicates (items 10 and 34, 2026-12-25)

Snapshot read live from GitHub on 2026-12-25 at `main`
`5e329e866c2644972c8b5ca6d58637edba845906`. Heads move; re-read every head,
check run and mergeable state before any merge. This section registers the
order and the duplicate verdicts only. It merges nothing and closes nothing:
every merge still needs a full green exact head (8/8), a clean mergeable
state and audit PASS, by the single merge owner, and no duplicate closes
before its survivor has merged and a line-by-line 100% containment proof
exists. The rename carrier #3497 still merges absolutely last.

### Wave state (item 34)

Gemini wave A is merged 5/5. Wave B is merged 4/5 after #4380 merged
(2026-12-24, merge commit on `main` `5e329e866c26`); its one remaining
carrier is #1812. Wave C is merged 1/6; its 5 remaining carriers are
#4058, #4330, #4268, #4303 and #4272. Wave membership no longer dictates
the merge order by itself: the registered order below is by readiness and
hot-file serialisation, and no required ancestor is jumped (none of the
sequence carriers is stacked on another; #4418 alone is stacked, on #4409).

### Registered merge sequence (item 10)

0. Green `main` first: the main-gates repair carrier (#4427 or its single
   successor) merges before this sequence, and `main` is proven green on
   its new head. `enforce_admins` activation (items 15 and 28) is its own
   step after that proof, never before it.
1. #4058 (SSO/SCIM, head `207e9f83bd5f` at snapshot, mergeable, blocked on
   checks, 7/8 success with Web pending). First because #1812 overlaps it
   in 22 files (integrations, settings providers, contract, schema, i18n,
   mocks, grants); serialising the larger carrier first leaves #1812 one
   union to resolve, not two.
2. #4330 (push/mail activation, head `57ad8ca8273b`, mergeable, blocked on
   checks). Small (24 files); its migration number is re-verified under
   item 33 before merge.
3. #4380 is already merged; it is not re-opened or rebuilt.
4. #1812 (Slack unification, head `bfe90ddff022`, mergeable, blocked on
   checks, 6/8 success with API and Web pending), after #4058 for the
   22-file overlap above. Wave B completes with this merge.
5. #4406 (register centralisation, head `e34ef86900bc` at snapshot,
   mergeable, blocked on checks). Last in this sequence: four migrations
   and the shared hot files (contract, schema, i18n, migration
   reservations) serialise behind every carrier above.
6. Then the remaining wave C carriers in order #4268, #4303, #4272, each
   unioned with the then-current `main`, renumbered under item 33 where a
   collision is proven, and checked 8/8 on its exact head before merging.
   #3497 remains absolutely last, after every carrier editing inside
   `pmis/`.

After each merge: read `main` checks on the new head, then union only the
next carrier in the sequence (hot files resolved keeping both sides, per
the table above). A carrier that becomes ready out of order may merge
early only if it jumps no required ancestor and shares no unresolved hot
file with the carrier ahead of it.

### Duplicate verdicts

No verdict below closes a pull request. Closing requires the survivor
merged first plus a file-and-line containment proof of 100%; any doubt
keeps the duplicate open.

| Duplicate | Survivor | Live evidence at snapshot | Verdict |
| --- | --- | --- | --- |
| #4416 (AI registry/citations/eval, 17 files) | #4268 (AI governance union, 33 files) | 16 of 17 files shared; the migration 999692 pair and the registry rules/service/test blobs are identical; #4268 controller endpoints are stricter (required service, no optional chaining) and its contract carries all four registry81 paths with richer schemas. Only #4416's generated `schema.d.ts` block is absent from #4268. | Folded except generated schema: regenerate `schema.d.ts` from the contract (`gen:api`) in #4268 during checking; do not hand-copy the generated block. Close #4416 only after #4268 merges and containment is proven. |
| #4411 (on-prem pull updater, 24 files) | #4417 (updater plus support centre, 39 files) | All 24 files of #4411 are present in #4417; 16 blobs identical, the 8 differing files are hot files (app module, contract, schema, i18n, settings) where #4417 is the superset; added-line comparison leaves only the contract version line. Migration 9703 is the same pair in both. | Contained in #4417. Close #4411 only after #4417 merges and containment is proven. |
| #4409 plus #4418 (updater, then support centre stacked on #4409) | Alternative route to #4417 | #4409 is a different implementation (migration 999673, host service, 635-line updater against 288 in #4417, unique panel/spec/Docker files); #4418 is stacked on its branch. It is not contained in #4417 and #4417 is not contained in it. | Third alternative, not a proven duplicate. Checking chooses one route (#4417 alone, or #4409 then #4418) and proves 100% containment of the other route's unique value before any closing. No migration from the losing route is carried over. |
| #4422 (web-only what-if, 15 files) | #4423 (saved what-if scenarios, sole carrier) | Settings section, A/B compare and float settings are folded into #4423; migration 9700 in #4423 is the only what-if settings migration, so #4422's 999946 migration is a duplicate and is not carried. Server CPM float was the one proven gap: the insight card reported the finish shift as float impact and no per-stage float. That gap is closed in #4423 by computing total/free float per stage on the server over the one graph engine (`scheduleGraph`), with the current-plan float delta; the client still computes no scenario float. | Folded in #4423 including server CPM float. Close #4422 only after #4423 merges and containment is proven. `pmis/apps/api/src/scenario/` is not touched by this fold. |
| #4219 and #4220 (Ask stage A/B orphans) | `main` Ask as merged since | Both are 7,642+ commits behind `main`; migrations 3210/3220 and the Ask service already exist on `main` in far larger form (Ask service 1,152 lines on `main` against 180/237 in the orphans), and #4220's ask-model exists on `main`. Line-by-line containment of every orphan addition in current `main` is not yet proven. | Orphans, not proven folded. Keep both open; checking either proves 100% containment against current `main` or names the unique remainder for a carrier. No closing on age alone. |

### What remains after this registration

Checking and merging only, in the order above: green `main`, then each
carrier unioned, renumbered where item 33 proves a collision, checked 8/8
on its exact head, audited, and merged by the single merge owner, with
duplicate closing strictly after survivor merge plus 100% proof.
