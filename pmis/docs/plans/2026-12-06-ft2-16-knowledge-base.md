# Plan: FT2-16 Knowledge base

Spec: `docs/specs/ft2-16-knowledge-base.md`. Contract 0.15.8603, migration 8603 (mirror `db/sql/202701021741_knowledge_values.sql`).

1. Migration 8603: two rows in `system_values_catalogue()`, patched in place.
2. API `apps/api/src/knowledge/` (query parsing, service, controller), registered in `app.module.ts`.
3. Contract: path `/knowledge/lessons`, schema `KnowledgeLessons`, history line; `schema.d.ts` regenerated.
4. Web: `api/knowledge.ts`, `components/Knowledge.tsx`, `pages/library/Knowledge.tsx`, Library tab, Site Lessons tab, page title, System values card, MSW handler, English and Arabic text.
5. Tests: `knowledge.rules.test.ts` (query rules, settings, mirror, no table or grant), `Knowledge.test.tsx`.

## Data reset
No new table, so no data-reset row. The two settings keys live in `settings`.
