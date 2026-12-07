# FT2-13 Competencies (كفاءات)

Design: a register in the existing register framework (no new table), so entry, two-level approval, template import and export, history, expiry radar, data reset and phone entry are reused. Migration 8616 adds lists CompetencyType and CompetencyLevel, the register `staff_competencies`, its fields, sections, template TPL-STAFF-COMPETENCIES, one data-reset part and a radar entry on `expiry_date`.

Permission: the register has its own module `competencies` (catalogue key with the full operational action set, separate from `contractors`); no grant or Matrix row is added, so actions are granted in the profile editor. Merge stays held for the owner's approval of the new permission module.

Tests: apps/api/test/staff-competencies.test.ts; counts updated in registers.test.ts and matrix.test.ts.
