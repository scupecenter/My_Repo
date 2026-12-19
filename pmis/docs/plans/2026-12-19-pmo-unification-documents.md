# PMO unification — documents, library and knowledge (decision 397, item(s) 27+28)

One central register under PMO; PMO sees all it is allowed, a project sees only its own records filtered server- and database-side. Site Hub and the plan stay under the project; the steering committee stays above PMO. Acceptance: two projects on the one register with no leakage, closure by the specialist reflected in the plan.

Implemented in this carrier (migration 12618, beside the saved-views migration 3990):

- Two perspectives on the same register, no second register and no per-project copy: `perspective=pmo` is the read-only portfolio rollup, `perspective=pmis&project_id=…` is the project/site records of that one project. Wired on `GET /documents/grid`, `GET /library/forms`, `GET /library/archive` and `GET /library/archive/rows` (the zip export shares the rows filter). A write declaring the PMO perspective is refused; writes keep going through the existing project/site doors.
- Mandatory linkage enforced, not just carried: project + plan item + unified request + responsible + due date are all-or-nothing (database CHECK on both library tables, the `lib_pmo_linkage_set` door with the creating door's rights, and the generate/template-save bodies). `project_ref` names a real project and is stored as its code.
- Project isolation in row security: a restrictive `pmo_project_isolation` policy on both tables hides a linked row from non-members while isolation is on (9432/9445), beside the existing site policy on generated documents; the API also reads the site/document as the caller before any definer door, so a direct id from another project answers not-found.
- Proof: `pmo-unification-documents.test.ts` — columns/check/policy on both tables, byte-identical mirror, migration re-run, partial linkage refused (23514), linkage door rights, two projects with no leak in list or by direct id, both perspectives, and PMO write refusal.
