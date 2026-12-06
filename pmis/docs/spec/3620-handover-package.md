# 3620 Handover package auto-generation (G-14)

Status: built in this draft PR (spec, plan, migration, runner, routes, settings card, package panel, tests); CI is the gate. Migration range 3620-3639 (prisma dir = sql number + 1).

## Goal
For each site, generate the handover package (for example the PAC package) automatically when the task or the warehouse receipt closes. It applies to Tower Installation (stream TE) and Civil Works (stream CW), including materials issued from the warehouse or bought directly from the supplier (linked to the warehouse movements and receipts). An uploaded HTML template is filled with the site data and is ready to print. A PDF template is supported by the same path (see Open points). Manual edits are kept.

## Reuse, no new engine
The Library forms engine already exists (migration 150/151, 711): `library_form_templates` (uploaded HTML, approved by an admin, one approved version per code), `library_generated_docs` (numbered, audited, rendered by `renderForm`), the CW forms DN, RN, PAC, FAC, and the Settings > Documents > Form templates screen. G-14 adds only the automatic trigger, the settings and the kept edits.

## Design
1. Setting `handover.autogen` = `{ "enabled": false, "rules": [ { "template_code": "PAC", "on": "task_close" | "movement_posted", "streams": ["CW","TE"] } ] }`. Default OFF, changes need a reason and are audited (the 0366 settings-door shape). Only templates whose status is `approved` ever generate; a rule naming a missing or unapproved template is shown as "waiting for an approved template" and does nothing.
2. Trigger `task_close`: a task of the template's `trigger_task_code` reaches state `approved` (closed). Trigger `movement_posted`: a warehouse receipt or return movement of the site is posted (links the lines to the package through `wh_movements.form_id`, as 711 does for DN/RN).
3. Runner: an hourly step in the existing policy tick (`jobs.service.ts`), idempotent. `handover_autogen_due(limit)` lists (template, site, task or movement) with no non-voided generated copy and no kept edit. For each item one transaction: `handover_autogen_one` numbers it and stores the data (origin = auto, generated_by = the system), the API renders it with the existing renderer and attaches it. An item that cannot generate (a guard such as open snags for PAC) is skipped with an audit row and retried next hour; nothing throws.
4. Manual edits kept: `library_generated_docs` gains `origin`, `edited_html`, `edited_by`, `edited_at`. An admin or the task L1 holder edits the generated copy (sanitized through the same allow-list); download and print serve the edited copy; auto-generation never overwrites a copy that exists, and a void plus regenerate is the only way to start over.
5. Settings card in Settings > Documents: the switch, the rules table, the state of each rule (waiting for a template, ready, last run).
6. Web: the generated package shows on the site's Library archive row as "auto" with an edit button. EN and AR.
7. Safety: no new table, no new permission key and no new RLS policy. What the migration adds: 5 columns on `library_generated_docs` (origin, edit_count, edited_by, edited_at, original_sha256); a column-level SELECT on the 4 read-only ones for `pmis_app`; EXECUTE on the 8 new functions for `pmis_definer` and `pmis_app`. No new table grant: every table the functions read or write (wh_movements, stage_definitions, task_definitions, task_instances, regions, sites, library_generated_docs) is already granted to `pmis_definer` on main (0007, 0008, 0026, 0053, 0151), so the earlier GRANT lines were removed. Templates stay admin-approved; nothing generates before an admin turns the switch on and approves a template.

## Open questions for the owner (not decided; built with the default shown)
1. PDF templates. Question: "Should an uploaded PDF layout be converted to an HTML layout, as the approved CW forms are, or should the PDF itself be filled?" Default built: HTML layout only. No decision from the owner is on record in this repo; an earlier version of this file said one was made, and that line is removed.
2. Stream "TI". Question: "In the handover package request, does TI mean the TE stream (Tower Installation)?" Default built: TE (the repo has no stream code TI). Follow-up: a rule may name TI; it is accepted as an alias and stored as TE (the Settings card labels the stream "TE (TI)"). The owner's answer is still open; if TI turns out to be a different stream, it is a setting and database change. Rules name streams in a list, so adding another stream later is a setting change.
3. Timing. The hourly run means a package appears within an hour of the close; an immediate run after the closing request can be added if wanted.

## Tests
API `handover-autogen.test.ts` (setting off by default, admin only, reason) and `handover-autogen-run.test.ts` (switch off does nothing, unapproved template skipped, approved template and closed task generate once, second run writes nothing, manual edit kept, voided copy not rebuilt). DB security `tests/db-security/cases/G14_handover_autogen.sql` (HOV-01..03). Web: settings card. Run in CI only.

## Built in this PR (draft)
- Runner: hourly policy tick calls `HandoverService.runAutogen` (job `handover_autogen`). Task closure is read from `ti.approved_date >= since`; movements from `wh_movements.status = 'posted'` and `posted_at >= since`.
- Routes: `GET/PUT /settings/handover-autogen`, `GET /library/handover/:siteId`, `PUT /library/generated/:id/edit`.
- Edit: a manual edit replaces the stored copy, bumps `edit_count`, keeps `original_sha256`, and is audited with a reason. The runner never overwrites an edited document.
- UI: Settings card (documents/forms) and a package panel on the Forms page.
- Not run against a database yet: CI is the gate.
