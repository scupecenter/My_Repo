# FR-6: follows, tags, locks, activity log across kinds of record (draft spec, nothing built)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Step 1, follows and tags from the kind catalogue: blocked on #919 (FR-5 entity layer), still open; no kind catalogue on main.
- Step 2, the per-record activity log entity_activity: no such function on main; depends on step 1.
- Step 3, locks on more kinds: needs the owner’s explicit yes; not started.
- Step 4, the lock row on the entity-features settings screen: depends on step 3.

## What exists today (main)
- Follows: X2 `follow` module (`follow/follow.service.ts`): follow a site or a register record; the database checks the caller can read it.
- Tags: personal coloured labels on records (migration 0740, `labels/labels.service.ts`): owner-only through row-level security, hidden never deleted.
- Locks: `entity-locks` (migration 0565): lock kinds for Warehouse and Daily Plan, on the model of register locks (0103): same administer right, reason, audit, step-up; the database decides (`ent_lock_set`, `ent_column_lock_set`); a locked target answers 403 `register_locked`.
- History: record history and version dialogs per register (`HistoryDialog`), audit log in Logs. No per-record activity timeline that joins comments, follows, state changes and locks.
- Not on main (in #919 and its stack): `entity_kinds` (0921, one catalogue of kinds), record links (0922), file sources (0923), `entity_features` (0924, which kinds have comments, follows or labels; locks explicitly left out for their own sign-off), entity comments, related panel.

## Gap
Each of follows, tags and locks keeps its own hard-coded list of kinds, and there is no single activity log for a record. #919 gives the catalogue for comments, follows and labels but not locks and not the activity log.

## Proposal (small stacked PRs, after #919)
1. Step 1, follows and tags on every kind in `entity_kinds` that `entity_features` lists: the follow and label functions read the kind list from the catalogue instead of their own CHECK lists. Same rights as today (the caller must be able to read the record via `entity_ref`); no new right. Test: a kind added in the catalogue gets follow and label with no code change.
2. Step 2, the activity log: a read function `entity_activity(kind, id, limit, before)` that merges, as the caller (security invoker, row-level security applies), the existing sources for that record: state changes and versions, comments (#919), link changes, lock changes, follow events (counts only, never names of other followers). No new table: it reads the audit and history rows that exist. Drawer tab "Activity" on the related panel. Nothing is shown the caller cannot already read.
3. Step 3, locks on more kinds (needs the owner's explicit yes, security-adjacent): extend the lock kinds of 0565 to kinds in the catalogue the owner names, with the same right, reason, audit and step-up, and the `register_locked` refusal in their writers. Built only as a non-active draft with the db-security suite; not activated without his decision.
4. Settings: the existing Entity features screen (#919) gets the lock feature row once step 3 is approved; labels, order and active flag only.

## Not covered
No change to anyone's read or write right, RLS, grants or the lock rules for registers. No sharing of personal labels. No new notification kinds.

## Open questions for the owner
1. Which kinds get locks in step 3 (warehouse and daily plan exist; sites, companies, documents?).
2. Should the activity log show follow events at all, or only record, comment, link and lock events?
3. Retention: the activity view reads existing audit rows, so it follows the audit retention; confirm no separate limit.

Connections to update when built: openapi, relations map, HANDOVER, EN/AR keys, db-security cases for any lock step, changelog fragment.
