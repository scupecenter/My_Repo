# FR-9: the one import/export pipeline, loop closed (migration 1098, contract 0.15.1098)

Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

## Reused, not rebuilt

- The one evaluator over the existing filter JSON: `apps/api/src/views/filter-compiler.ts` + `filter-catalog.service.ts` (F3, migration 0117). Every list screen with the filter builder compiles the same tree through it (sites, tasks-board, assignments, warehouse-movements, audit-log, security-log, library-archive, site-master menus, every register list, the dashboard). No new language, nothing added.
- The one export spec: `apps/api/src/exports/master-layout.ts` (the Master layout, contracts 0.2.2/0.2.3/0.15.34) with the exports controller and schedules. Nothing added.
- The one import pipeline: the import batches (parse, validate, preview, apply; migrations 0037, 0051, 0060, 0073, 0074, 0075, 0083). Its last declared step was missing: the undo.

## Built: the undo of an applied register batch

- Door: `POST /import-batches/{batch_id}/undo` -> `imp_undo_batch(batch, version, reason, stepup)` — the route and the shape the contract declared at 0.7.0 ("an undo is a new version of each record that restores its before values, reviewed like any other").
- Holder: the uploader or a System Admin (the rule of the discard), a reason, a step-up, If-Match. Audited `import_batch_undo`; the batch closes `undone` (the status the enum declared since 0037).
- Per row, through the existing record doors with the caller's own rights: a created record still in the open flow is voided (`reg_void_record`); an updated record is re-saved with the old cell values of the row's `diff` (`reg_save_record`, a new version in the normal flow). A created record already approved, or a row a door refuses, is listed in `outcome.held` and the batch still closes.

## Applies / does not apply

- Applies to: register batches (register_key set), any register.
- Does not apply to: New sites batches, stream batches and Master runs (refused 409); records already approved (listed in held, corrected by hand in the register). Both follow-ups if asked.

## Rollout

Additive migration; no new table; no grant, role or permission change; the data reset plan is untouched (no new config).

## Built (follow-up, 0.15.1492): the unified filter tree on export views

- `POST /exports/master`: the view body takes the optional `filter` (the F3 filter tree of 0.15.31, as an object). The export hands it to the list endpoint of the source as its `filter` parameter, compiled there by the one evaluator (`apps/api/src/views/filter-compiler.ts` + `filter-catalog.service.ts`) beside the quick parameters of `filters`; the list's row security, regions and field rules apply, and a bad tree answers the list's 422. The Export Info sheet names the tree.
- The `view` of an export schedule (`PUT /exports/schedules`) takes the same optional `filter`; it is checked when the schedule starts, through the same start body.
- No migration, no new table, no new filter language, no grant, role or permission change.
