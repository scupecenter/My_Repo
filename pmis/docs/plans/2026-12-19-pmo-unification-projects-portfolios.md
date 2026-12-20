# PMO unification — projects and portfolios (decision 397, item 17)

One central register per topic under PMO; PMO sees all it is allowed, a project sees only its own records filtered server- and database-side. Site Hub and the plan stay under the project; the steering committee stays above PMO. The PMO projects register is the origin and entry of projects; entry is filtered by the person's project assignment, PMO sees all projects and portfolios. Acceptance: two projects on the one register with no leakage, closure by the specialist reflected in the plan.

Audit fix: linkage is enforced all-or-nothing in the database, table comments are preserved (marker appended once), 9395 grants are declared and table-guarded, and partial/excluded are required in the contract.

Renumbered 12626 -> 9700 (2026-12-19, coordinated migchain renumber): lexicographic order ran 12626 before 9643_pmo_projects_portfolio creates pmo_portfolios, so the guarded portfolios block silently skipped on a fresh database. 9700 is free in main, its reservations and claims, sorts after 9643 and before 9701/9702/9890/9979; mirror byte-identical, reservation row and counters/OpenAPI/C4/inventory updated, unioned with main 83b0f66b in the same push.
