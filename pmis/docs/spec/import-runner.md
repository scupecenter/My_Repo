# Import runner (U-08)

One runner for the importers that take an approved template. No new table, no migration, no new permission key, no role change.

## Profile
`apps/api/src/imports/import-runner.ts` defines `ImportProfile<Row, Out, Ctx>`: `parseRow`, optional `validateRow` (pure, lists the errors of one row), optional `diffRow` (create, update, unchanged), `apply` (writes through the importer's own database door), optional `afterApply` and `undo`, and the wording the importer used for its refusals.

## Runner
`runTemplateImport` does what every importer repeated, in this order: file present, xlsx guard (size, macros, zip bomb), workbook load, hidden `_tpl` sheet, template id accepted by the profile, current active version, issued header row, row limit (Settings, Security, Limits, `import.max_rows`), `parseRow` and `validateRow` per line, counts, `apply`, success log line, `afterApply`.

A refusal is a 422 `template_rejected` with a `reason` code (`not_xlsx`, `tpl_missing`, `wrong_template`, `template_unknown_or_inactive`, `outdated_version`, `checksum_mismatch`, `size_or_rows_exceeded` or the guard's own code). It is logged at warn level and the log row is committed. Row errors are returned together as one validation problem, with the line of each.

## Profiles in this change
- Holidays (TPL-HOLIDAYS, door `admin_import_holidays`).
- List values (TPL-LISTVALUES, per-row `admin_save_list_value`, counts create, update, unchanged).
- Companies (the company templates, door `company_import_rows`).

Behaviour of each importer is unchanged: same access check, same codes, same messages, same log source and lines, same result body.

## Later
Staff, daily plan and structure proposals become profiles when they are converted. A job row (U-06) is attached through `afterApply` once U-06 exists.
