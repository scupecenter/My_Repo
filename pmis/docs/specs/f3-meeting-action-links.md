# F3 meeting actions linked to an issue or a risk (migration 0883)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

The action items of a meeting are the child list `action_items_list` of the Meetings register. They had a task link (`task_id`). Two more columns of the same kind are added: `issue_id` (column type `issue`) and `risk_id` (column type `risk`).

- Check at save (`reg_clean_cell`, patched in place and safe to run twice): the id must exist and be inside the caller's regions (a global risk is open to everyone who can read Meetings). Otherwise 422 `unknown_issue` or `unknown_risk`.
- Display: `RecordRefs.issues` (id to title) and `RecordRefs.risks` (id to code); the cell shows the title or the code, and an id input with a hint while no name is known.
- `meeting_action_followup()` lists, read only, the open actions whose linked task, issue or risk is already closed. It is owned by `pmis_definer`, not granted to the application, and the migration prints the count as a NOTICE. Nothing is closed for the person.
- No new table (reset plan unchanged). No grant, role, permission or default change. Old actions keep their data.
- Covered: register field options, API refs, contract, web cell and EN/AR hint, mock data, API test `apps/api/test/meeting-action-links.test.ts`, web test in `p5Registers.test.tsx`.
- Excluded: closing an action automatically when its link closes; a screen for the follow-up list (it needs a grant, to be decided).
