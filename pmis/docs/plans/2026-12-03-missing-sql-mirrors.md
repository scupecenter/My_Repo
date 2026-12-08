# Plan: missing db/sql mirrors

Parent assignment 2026-12-03. No migration; contract line 0.15.4638 only.

1. Scan every migration folder on main against db/sql by name: six without a mirror -> 0001_init (by design), four byte-identical under a drifted name (decision raised: rename per the #1975 rule or leave), and 0422_section_ar (truly missing).
2. Add `db/sql/0422_section_ar.sql` as a byte-identical copy (#1975 naming rule).
3. Add `apps/api/test/mirror-files.test.ts` (source only, no database): mirror presence for every folder, byte-identity of the added mirror.
4. Docs: spec, this plan, relations-map row, Arabic fragment, contract line. No CHANGELOG.md edit.
