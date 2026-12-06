# Import resolves a link by the record number (migration 4330)

Status: built in this PR. Additive. No new table, no new column, no new settings key, no permission key, no contract change (no endpoint or schema changes; the change is inside the staging of the data upload).

Links review, gap 19.

## Why
A link cell of an upload had to hold the id of the record it points to. People who fill a sheet know the number (the PO / WO No. of an order, the plate number of a vehicle, the issue number), not the id. A number either passed the staging without a word or, for the six links of 0642, was an error that only said "not an id".

## What
- A link cell that holds a number is resolved where the picker would offer the record: the link's target register, record type, state and filters (`register_links`, 0408-0410), the caller's regions (`wf_actor_regions(target, 'view')` and the region read rule), and the same site when the link is `same_site` and the row names a site.
- The number is matched against the plain data keys of the link's label fields (`imp_link_number_fields`): the `a|b` alternates count, `field>key` and `@party` do not name a number on the record itself and are skipped. The match is case-insensitive and trimmed.
- Exactly one match: the cell becomes the id and the row goes on (the 0642 id check then runs on it like on a typed id). No match: `link_not_found` on the column. More than one: `link_ambiguous` on the column ("use the record id"). As for every cell error of the upload, the value is dropped from the staged row and the report names the column.
- A cell that already holds an id keeps the old path untouched. Blank cells are no error, as before.
- The vehicle link of the Car Dispatcher is the one checked link that is not declared in `register_links`; it resolves by the plate number, in the same scope 0642 checks it (a current approved vehicle the caller's regions let them see). If the link is declared one day, the declaration wins and this built-in row steps aside.

## How
- `imp_link_number_fields(text[])`, `imp_link_resolve_data(text, jsonb, uuid)`, `imp_link_resolve_errors(text, jsonb, uuid)` (migration 4330, definer-owned, EXECUTE to pmis_definer and pmis_app by convention, read only apart from the answer).
- `imp_stage_register_row` is patched in place (from the stored text, asserted, idempotent; the anchor is the 0642 link-check line, expected exactly once): resolve, report, then the 0642 check.

## Not covered (named, not hidden)
| Case | Why |
|---|---|
| Resolve by the full label text ("PO-7 · Contractor") | the label can join several fields and the company; matching it whole is fragile. The number fields are the documented way. |
| Resolve across states other than the link's target state | the picker offers exactly that state; the upload accepts what the picker offers. |
| Links that are switched off | an inactive link resolves nothing, as it checks and shows nothing. |
| The hand-written entry rules of some registers (invoices, issues, quality, change control, dismantle, warehouse, risks) | they run as before; this change is in the staging, not in the rules. |

## Load and safety
One candidate query per link cell that holds a non-id value, capped at two rows. Nothing is written by the functions. Rollback: re-run the previous definition of `imp_stage_register_row` (the patch is additive and guarded).

## Tests
API `import-link-resolve.test.ts` (pure checks: mirror byte-identity, the three doors, the scope, the messages, the patch anchor; no database in this environment, SQL/API not run here).
