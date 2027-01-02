# PMO unification — risks and change control (decision 397, items 13+15)

One central register per topic under PMO; PMO sees all it is allowed, a project sees only its own records filtered server- and database-side. Site Hub and the plan stay under the project; the steering committee stays above PMO. Acceptance: two projects on the one register with no leakage, closure by the specialist reflected in the plan.

Implementation (12610): the ten linkage fields are required=true, enforced at submit by reg_validate so draft creation never breaks; project_ref is in the list for the project perspective. A restrictive policy narrows risks/change_control rows by project_ref (project id or code) when project isolation is on, so site-less risks cannot leak across projects; an unlinked draft is visible to its creator only. Proven by the two-project no-leakage test in pmo-unification-risks-change.test.ts.
