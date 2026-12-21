# PMO settings registry keys and project-save guard (migration 9660)

- `pmo.settings` and `pmo.telecom_metrics` are declared in the central settings registry with their seed defaults, owner doors, screens and consumers, so the completeness check stays empty.
- `pmo_project_save` runs its programme-consistency check as dynamic SQL only when the programme tables exist, so project creation works before they land.
