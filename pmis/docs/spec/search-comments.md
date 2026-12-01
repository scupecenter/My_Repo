# ENG-3: comments in the global search, the option (migration 1445, contract 0.15.1445)

Owner decision 2026-12-01 16:40 (engine reuse, ENG-3). Warehouse items are already a group of the global search (`warehouse_items`, module warehouse view), so this item is comments only.

## This step
A Settings option, off by default: `search.include_comments` = `{"enabled": false}`. Edited in Settings > Documents > Search (existing section). Own save with reason, If-Match and one audit row `search_comments_update`. System Admin or an `admin.settings` delegate. Guarded reader `search_comments_json()` and writer `admin_save_search_comments()`.

## Not in this step (waits for the owner's explicit yes)
The search group `comments` itself: which comments a caller may find. Plan: a comment is found only when the caller can already open its parent (a task on a site by the sites view right and region, or a register record by the register's module right and region), the same reach rules as the groups tasks and registers. No new grant, no change to row level security. The group appears only while this option is on.

## Screen
A switch with a hover hint under the counts of Settings > Documents > Search. EN and AR.

## Tests
API: off by default, admin only, reason, version, audit before and after. Web: the switch saves with a reason and moves the version; the server refuses a missing reason and a stale version.

## Rollout
Applies to the Settings option only; global search results do not change until the group step is approved and built. Does not apply to warehouse items (already searchable). Off by default.
