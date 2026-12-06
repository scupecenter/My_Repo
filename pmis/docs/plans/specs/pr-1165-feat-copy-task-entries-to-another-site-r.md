# feat: copy task entries to another site (R3-9 follow-up for tasks)

Spec note for PR #1165, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: copy task entries to another site (R3-9 follow-up for tasks)
- Base branch: `main`
- Size: 11 files changed, 377 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (25): action, title, hint, fields, f_values, n_values_one, n_values_other, nothing, sites, search, pick, no_sites, dry_run, line_writes, line_overwrites, s_loading, s_missing, s_locked, s_same, s_needs_overwrite, overwrite, go, done, remove, note
- ar (29): action, title, hint, fields, f_values, n_values_zero, n_values_one, n_values_two, n_values_few, n_values_many, n_values_other, nothing, sites, search, pick, no_sites, dry_run, line_writes, line_overwrites, s_loading, s_missing, s_locked, s_same, s_needs_overwrite, overwrite

## Tests added
- Copy to another site (`apps/web/src/components/TaskCopyToSite.test.tsx`)
- shows the dry run for a chosen site, writes the dates with the normal task save and lists the result (`apps/web/src/components/TaskCopyToSite.test.tsx`)
- copy task entries to another site: the dry run (`apps/web/src/lib/taskCopy.test.ts`)
- writes the dates and the filled values, never an empty one (`apps/web/src/lib/taskCopy.test.ts`)
- a field the source leaves empty is not copied (it cannot blank the target) (`apps/web/src/lib/taskCopy.test.ts`)
- asks before replacing: a target that holds a different value is not written unless replacing is allowed (`apps/web/src/lib/taskCopy.test.ts`)
- only the chosen fields are written, and what is already equal is left alone (`apps/web/src/lib/taskCopy.test.ts`)
- is refused for a missing task and a task the person cannot edit; a milestone actual date is automatic (`apps/web/src/lib/taskCopy.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/TaskCopyToSite.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/taskCopy.ts`
Tests:
- `apps/web/src/components/TaskCopyToSite.test.tsx`
- `apps/web/src/lib/taskCopy.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-r39-task-copy.md`
- `docs/customer/copy-site-repeatable-tasks.md`
- `docs/specs/r3-9f-task-copy-to-site.md`
