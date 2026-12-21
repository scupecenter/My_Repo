# Report builder

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Done (verified 2026-12-09)

## Agreed details
Build, save, run and schedule a report from any register, on the page `/reports` (a plain link in the Data hub).

## Rules
- A report is a saved view of the screen `register-<key>`: the filters as the AND/OR tree and the export columns in order. It keeps what saved views already do: private by default, versioned, shared with the views.share right, hidden fields stripped per reader. It also shows in the register's own views bar.
- Run is `POST /exports/master` with a `view` block. Schedule is `PUT /exports/schedules` with `spec.view`, the mail option and a cadence (P7b, contract 0.15.584).
- Register exports have no sort, so none is offered.
- The source list shows only registers the user may export. The export grant, regions and field rules are re-checked on every run, so a report never widens what anyone gets.
- No new table, no migration, no permission change, nothing stored beyond the saved view.
- EN and AR; buttons have a hover hint and an aria-label.

## Connections
Saved views, scheduled exports (#273, #568), the filter tree editor, rights, the Data hub link. Not applicable: data reset (no table), audit (exports already audit), openapi (no contract change).

## Reserved numbers
None (no migration, no contract label).
