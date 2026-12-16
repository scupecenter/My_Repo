# Export writes the label of a linked record next to the id (migration 4331)

Status: built in this PR. Additive. No new table, no new column, no new settings key, no permission key, no contract change (no endpoint or schema changes; the change is the content of the register sheets the export writes).

Links review, gap 21.

## Why
The register sheet writer (Master export, view export, site pack, the archive of a reset) wrote `data[code]` as it is: a link column held the raw id, and `register_link_label` was used only by the pickers and the Linked records view. A person reading the sheet saw `3f6e…` and had to open the app to know which order that is.

## What
- Every link column (a field with a declared active link in `register_links`) gets a sibling column **"<header> (label)"** right after it, with the label of the linked record built from the link's own label fields (the same text the picker shows).
- The id column is untouched, so the sheet still pastes back into the Master import. The label column is not a template column; the import ignores it with the usual "extra column" note.
- The label follows the caller's own rights, exactly as the Linked records view (0650): `export_link_label_map` is SECURITY INVOKER, the region read rule and the caller's view right of the target register decide. An id the caller may not read gets no label (the id itself was already on the sheet). The label falls back to the short id, as the pickers do.
- The id may be the entity id or, for the `hlc` register links, one of its version rows; both are recognized.

## How
- Migration 4331: `export_link_defs(register)` (the active declared links of a register, definer) and `export_link_label_map(register, field, ids)` (invoker, id to label map of one sheet page). EXECUTE to pmis_definer and pmis_app by convention. Read only.
- `master-layout.ts`: `withLinkLabelColumns(columns, linkFields)` (pure) adds the sibling columns; `link_label` joins the column source union.
- `master-export.service.ts` `registerSheet`: expands the columns once per sheet (Master layout and saved-view columns alike), resolves the labels per page with one query per link column, and writes them.

## Not covered (named, not hidden)
| Case | Why |
|---|---|
| Sorting or filtering the sheet by the label | the export writes rows; it has no sort or filter of its own (the saved view sorts before the rows are read). |
| A label for a record the caller may not read | the label cell stays empty by design; the id was already visible. |
| The Master sheet itself | it holds Site Master values, not register link columns. |

## Load and safety
One extra query per sheet for the link list, and one per link column per page (ids of that page only). No writes. Rollback: the label columns are additive; dropping the functions and the expansion restores the old sheet.

## Tests
API `export-link-labels.test.ts` (pure: mirror byte-identity, the two doors, the invoker rights, the column expansion; no database in this environment, SQL/API not run here).
