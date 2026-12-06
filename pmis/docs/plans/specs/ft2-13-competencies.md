# FT2-13 Competencies (كفاءات)

Design: a register in the existing register framework (no new table), so entry, two-level approval, template import and export, history, expiry radar, data reset and phone entry are reused. Migration 8613 adds lists CompetencyType and CompetencyLevel, the register `staff_competencies`, its fields, sections, template TPL-STAFF-COMPETENCIES, one data-reset part and a radar entry on `expiry_date`.

Permission: the register reuses the existing module `contractors`, so no permission key, grant or Matrix row is added. A separate module for competencies would need a catalogue key and is left to the owner as a later, merge-held step.

Tests: apps/api/test/staff-competencies.test.ts; counts updated in registers.test.ts and matrix.test.ts.
