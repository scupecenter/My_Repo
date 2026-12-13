# PMO settings registry keys (migration 9669)

- The two PMO settings keys (`pmo.settings`, `pmo.telecom_metrics`) are declared in the central settings registry with their complete seed defaults, owner doors, PMO screens and consumers, so the completeness check stays empty.
- The programme-consistency check in `pmo_project_save` runs as dynamic SQL only when the programme tables exist, so creating a project no longer fails before they land.
