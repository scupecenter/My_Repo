# PMO unification — attendance and timesheets (decision 397, item 23)

One central register under PMO; PMO sees all it is allowed (`perspective=pmo`, admin.settings or attendance.read region scope), a project sees only its own records (`perspective=project&project_id=`, membership or System Admin, filtered server- and database-side by the derived project: linkage project, else the site's project). Rows, search, totals and timesheets come from the same filtered set, so no other project leaks through any of them; an unknown or unjoined project answers not found. Site Hub and the plan stay under the project; the steering committee stays above PMO.

Linkage is all-or-none, adapted to the actual model: a punch may be off-site with no site/task and a timesheet week may span projects, so an unlinked legacy row stays central-only, while a linked row must carry project + plan item + unified request + responsible + due date (CHECK on every write path; the linkage door refuses partial, fake or mismatched references and audits). Site, state and audit already ride the existing tables. A restrictive `pmo_project_isolation` RLS policy on both tables narrows direct access when project isolation is on.

Acceptance: two projects on the one register with no leakage in rows/search/totals/timesheets, partial/fake linkage refused, closure by the specialist reflected in the plan.
