# Workflow editor: Registers feeding this task (G-C13, option A)

Gap G-C13 of the registers review (2026-12-05): the workflow editor does not show which registers feed a task; the wiring lives in Settings > Registers > Columns (task source rules) and the Matrix.

Change (web only, no migration, no API or contract change): a read-only card "Registers feeding this task" on the task form of the editor. It reads `GET /settings/task-source-rules` (active rules for the task code), shows the register and the date field that gives the task its date, and links to Settings > Registers > Columns. If the rules cannot be read the card says so. Nothing is editable there; no right, grant or table access changes. EN/AR labels.

Not changed: the editor still has no register objects; the template regeneration on publish (`admin_wf_publish` never calls `tpl_sync_all`) stays with the Excel-gap build agent.
