# Standard governance roles seed (migration 12706)

- `PMO_MANAGER` and `SPONSOR` already existed (12311) and are not re-seeded.
- New least-privilege assignable templates: `QA_ASSURANCE` (assurance reviewer,
  no approve/entry), `BENEFIT_OWNER` (reviewer), `RISK_MANAGER` and
  `CHANGE_MANAGER` (reviewer/data-entry inside their narrow default modules, no approval), and
  `SUPPLIER_VIEWER` (viewer, read-only, isolated to the projects named on the
  assignment and held by membership).
- No new roles table and no change to `project_members`; assignment scope stays
  fail-closed (12312).
