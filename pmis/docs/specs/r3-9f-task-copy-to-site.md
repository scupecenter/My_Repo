# R3-9 follow-up for tasks - Copy task entries to another site

Status: draft. No migration, no contract change. Web only (writes go through the existing task endpoints).

From a task's drawer, copy its entries to the matching task on other sites.

## What it does

- `lib/taskCopy.ts` builds a **copy plan** per target site: which of `planned_date`, `actual_start`, `actual_date` and the entry values would be written, and which of them overwrite a different value the target already holds. A field the source leaves empty is never copied, so it cannot blank the target.
- The plan states: `loading`, `missing` (target site has no such task), `locked`, `ready`, `same` (nothing to change), `needs_overwrite`.
- `TaskCopyToSite` (from `TaskDrawer`) shows the dry run per site and applies the confirmed copies, reporting per-site results.

## Out of scope

- Copying attachments, comments or assignees.
- Creating a task on a site that does not have it.
- Repeatable-task instance numbers (that is the follow-up on #1174).
