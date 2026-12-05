# E4 - Paste and fill-down use the import wizard cleaning rules

Status: draft. Contract 0.15.3810, migrations 1423 and 3810 (mirrors under `db/sql/1423_*` and `db/sql/3810_*`).

When you paste cells into a table, or drag fill-down over a range, the values now go through the same cleaning rules as the import wizard. Paste, fill-down and file import produce the same result for the same input.

## Cleaning rules applied on paste and fill-down

- **Arabic-Indic digits** (٠١٢٣٤٥٦٧٨٩) are converted to ASCII digits.
- **Arabic and localized dates** are parsed into ISO dates the same way the import wizard parses them.
- **Yes / no values** are normalized (نعم / لا and their English forms) to the boolean the field expects.
- **List fields** use the wizard's fuzzy matching: a pasted value that is close to a list option resolves to that option instead of failing.
- Cleaning runs **per cell, against that column's field rules**, so a text cell and a date cell in the same paste each get their own handling.

## Paste size cap

- Paste is capped by a settings value (`paste.max_cells`), **default 500, range 10-5000**. A paste over the cap is rejected with a clear message before any cleaning runs.

## Shared module

- The cleaning logic is one shared module used by the import wizard, paste, and fill-down, so the three entry points cannot drift apart.

## Out of scope

- Changes to the import wizard's own flow or its UI.
- New field types.
