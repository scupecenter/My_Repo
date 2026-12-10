# Cross-site impact of a record (L-A6)

The register drawer has an "Impact" section with two buttons: "What this affects" (the records that name this one, then the ones that name those, up to three steps) and "What this depends on" (the records this one names, up to three steps). Each record shows its register, state and site; a chip says when the impact reaches other sites than the record's own.

- API: `GET /registers/{register_key}/{entity_id}/impact?direction=from|to&depth=1..3`. It walks the existing `record_related()` reader step by step, so the register link catalogue (Settings > Register links) decides the edges, and rights, regions and row-level security are the ones of the related-records panel. A record the caller may not read is not reached.
- At most 100 records; the answer says when it was shortened. Each record is listed once, at its shortest step.
- Site codes are shown only for sites the caller may view; others show as "Another site".
- Read only. No migration, no setting, nothing stored.

## Site graph and "what is affected if late" (L-A6 extension)
- Site page, button "Sites sharing a company or order": `GET /registers/site-graph/{site_id}` lists the other sites with a task of the same contractor company, and the other sites with a Procurement record of the same PO/WO number. Other sites only within the caller's Site Register regions; company names only with the Contractors view (else the company shows as "Company"); Procurement records only within the Procurement reach.
- Task drawer, button "What is affected if late": `GET /registers/task-delay/{task_id}` lists the later tasks of the same site (task predecessors, followed to the end, each once) and the records, snags and documents named on the task (the related panel's reader, same rights).
- Read only, loaded when the button is pressed. No migration, no setting.
