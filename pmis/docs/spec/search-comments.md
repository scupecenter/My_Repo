# ENG-3: comments in the global search, the option (migration 1445, contract 0.15.1445)

Owner decision 2026-12-01 16:40 (engine reuse, ENG-3). Warehouse items are already a group of the global search (`warehouse_items`, module warehouse view), so this item is comments only.

## This step
A Settings option, off by default: `search.include_comments` = `{"enabled": false}`. Edited in Settings > Documents > Search (existing section). Own save with reason, If-Match and one audit row `search_comments_update`. System Admin or an `admin.settings` delegate. Guarded reader `search_comments_json()` and writer `admin_save_search_comments()`.

## Step 2 (contract 0.15.1456, no migration): the search group `comments`
Owner decision 2026-12-01 17:15 (Ahmed's quote-reply "نعم", relayed by Main): comment search, exposure only to those who can read the parent, off by default.
- The group `comments` appears in `GET /search` only while the option is on. Title is the first 120 characters of the comment; subtitle is the site and task, or the register name; the hit opens the task on its site page or the register record.
- Task comments: the task's site must be in the caller's Site Register reach (module `sites` view and region), the same rule as the tasks group.
- Register comments: the current, not voided register record must be in the caller's reach for that register (module view and region or global), the same rule as the registers group.
- Row level security on `comments` applies beneath. No new right, grant or policy.

## Screen
A switch with a hover hint under the counts of Settings > Documents > Search. EN and AR.

## Tests
API: off by default, admin only, reason, version, audit before and after. Web: the switch saves with a reason and moves the version; the server refuses a missing reason and a stale version.

## Rollout
Applies to the global search box and the search page once a System Admin turns the option on. Does not apply to warehouse items (already searchable). Off by default.

## Step 3 (same option, same `comments` group, no migration, label stays 0.15.1456)
Ahmed 2026-12-01 17:58:01 (30-item list, item 29, via Main): comment search adds status updates and meeting decisions.
- Weekly status update summaries: found by the Sites regions of the caller (the rule of the status page); the hit opens `/status-updates`.
- Meeting minutes (the decisions text of a meeting): found by the Meetings module and region reach (the rule of the meetings group); the hit opens `/registers/meetings`.
- Row-level security applies beneath; no new right. Still off until the same option is on.
- Not built here: a deep link that scrolls to the single comment. The hit opens the parent as today; a highlight needs a web change and is listed as open.

## Step 4 (spec only, not built): deep link to the single comment
Main 18:37:51: spec it, build only after Main confirms.
- The search hit already carries the parent link and the comment id. Add `#comment-<id>` to the link of a comment hit (no API change: the id is in the hit today).
- Web: the shared `Comments` component gives each comment `id="comment-<id>"`, reads `location.hash` once the list has loaded, scrolls that comment into view and marks it for a few seconds (a soft highlight; reduced-motion users get no animation). A hash that matches no comment (deleted or not yet loaded) does nothing.
- Applies to: comments on records, site and task threads that use the shared component. Does not apply to status update summaries and meeting minutes (they are not comments; they open their page as in step 3).
- No migration, no grant, no setting. Still off until the comment search option is on. Web test: the hash scrolls and highlights; a bad hash is ignored.
