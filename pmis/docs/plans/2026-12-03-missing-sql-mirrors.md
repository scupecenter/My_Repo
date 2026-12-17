# Plan: missing db/sql mirrors

Parent assignment 2026-12-03. No migration; contract line 0.15.4638 only.

1. Scan every migration folder on main against db/sql by name: 0001_init (by design) and four byte-identical under a drifted name; 0422_section_ar already has its legacy N-1 mirror 421_section_ar.sql, byte-identical.
2. Rechecked on live main: the mirror already exists as `db/sql/421_section_ar.sql`, byte-identical; add no duplicate.
3. Add `apps/api/test/mirror-files.test.ts` (source only, no database): mirror presence for every folder, byte-identity of the added mirror.
4. Docs: spec, this plan, relations-map row, Arabic fragment, contract line. No CHANGELOG.md edit.
