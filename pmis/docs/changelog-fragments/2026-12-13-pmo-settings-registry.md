# PMO settings registry and project-save guard

- The PMO settings keys `pmo.settings` and `pmo.telecom_metrics` (off by default) are declared once in the central settings registry with their complete seed defaults, owner door, screen, Arabic/English labels, audit policy and where-used consumers (migration 9936, contract 0.15.9936).
- Saving a PMO project no longer answers 500 when the programme tables do not exist yet: the programme-consistency check in `pmo_project_save` now runs dynamically only when those tables are present.
