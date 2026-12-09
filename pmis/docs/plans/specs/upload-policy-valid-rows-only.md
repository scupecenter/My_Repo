# Third upload policy: valid rows only (m005)

## Covered
- A third upload policy option in Settings > Data > Import: "valid rows only". With it, an ordinary master file contributes only the rows that pass validation; invalid rows (for example a cell containing a formula) are left out, and each skipped row appears with its reason code in the run result and in a "Skipped rows" sheet of the comparison report.
- Valid rows pass through the same sequence-enforcement path with no change to rules, locks, or audit, and the file's sites are not opened. Any row a database trigger rejects at submit is still recorded as failed and is never silently skipped. Historical load is unaffected.

## Excluded
- No new table; no permission or security change; no historical-load change; no deployment.

## Connections checked
- Settings persistence; i18n EN/AR; the existing import run/result and comparison-report mechanisms; sequence enforcement and trigger failure recording.

## Docs
- Changelog fragment `2026-12-01-upload-policy-valid-rows-only.md`; customer doc `docs/customer/imports.md`.

## Registers adjusted
- None.

## Rollout
- New migration (1410) with its db/sql mirror, additive only. Policy is opt-in; existing policies unchanged. Not run locally; CI is the first run.
