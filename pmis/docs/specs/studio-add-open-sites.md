# Workflow Studio: add a task to the open sites (AUTO-GAP2-STUDIOADD)

Gap: `StudioAdd.tsx` sent `add_to_open_sites: false` always, so a task added to a published version never reached the sites already open.

Behaviour: when the insert preview reports `version_status = published` and `open_sites > 0`, the add screen shows a checkbox (off by default) with the text `wfe.add_open_sites` and the count. `add_to_open_sites` is sent as true only when it is ticked. A draft version, or a version with no open sites, shows no checkbox and sends false (a draft reaches sites at publish). No migration, no new setting: the API (`workflow-editor.service.ts`, `admin_wf_task_insert`) already accepts the flag and applies it to published versions only. Off by default keeps today's behaviour until the user chooses.

Tests: `studio.test.tsx` (draft shows no checkbox; published preview shows it, request carries the ticked value).
