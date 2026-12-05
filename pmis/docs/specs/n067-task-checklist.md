# N-067 part 2: checklist on a task, with a tick on each item

Status: built (migration 0887, contract 0.15.887). Part 1 is the checklist builder for form templates (`n067-stage-checklist-templates.md`).

## What
The task drawer has a Checklist tab. People who can read the task see its items and who ticked each one and when. People who hold the sites edit right in the task's region add items, tick and untick them, and remove them. A task holds at most 50 items of up to 200 characters.

## Data
`task_checklist_items` (task, region, position, label, done, done by, done at, created by). Foreign key to the task with `ON DELETE CASCADE`, so the items go with the task (and with a sites data reset, listed in `data_reset_plan`/`data_reset_core` and `docs/ops/data-reset.md`).

## Rules
- RLS: a new select policy, the same region read check the task delay periods use (`app_region_read`). No existing policy changes.
- Writes only through `task_checklist_add`, `task_checklist_set` and `task_checklist_remove` (definer functions, with the `wf_backstop` trigger as the backstop). They check the task is visible and that the caller has `sites.edit` in its region (403 `action_forbidden`; 404 when the task is not visible).
- Not audited: light task state, like a reaction on a comment (0346).
- No new permission, role or setting. The limit of 50 items is a fixed bound of the table door.

## Code
API: `workflow/task-checklist.service.ts` and `.controller.ts`, `test/task-checklist.test.ts` (database test, runs in CI). Web: `api/taskChecklist.ts`, `components/TaskChecklist.tsx` (+ test), the tab in `components/TaskDrawer.tsx`, mock handlers in `mocks/handlers.dashboard.ts`, EN and AR keys `tchk.*`.
