# Plan: FT2-16 Knowledge base

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.


Spec: `docs/specs/ft2-16-knowledge-base.md`. Contract 0.15.8603, migration 8603 (mirror `db/sql/8603_knowledge_values.sql`).

1. Migration 8603: two rows in `system_values_catalogue()`, patched in place.
2. API `apps/api/src/knowledge/` (query parsing, service, controller), registered in `app.module.ts`.
3. Contract: path `/knowledge/lessons`, schema `KnowledgeLessons`, history line; `schema.d.ts` regenerated.
4. Web: `api/knowledge.ts`, `components/Knowledge.tsx`, `pages/library/Knowledge.tsx`, Library tab, Site Lessons tab, page title, System values card, MSW handler, English and Arabic text.
5. Tests: `knowledge.rules.test.ts` (query rules, settings, mirror, no table or grant), `Knowledge.test.tsx`.

## Data reset
No new table, so no data-reset row. The two settings keys live in `settings`.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Migration 8603: two rows in system_values_catalogue() patched in place | apps/api/prisma/migrations/8603_knowledge_values |
| 2 | API apps/api/src/knowledge (query parsing, service, controller) registered in app.module.ts | knowledge.query.ts, knowledge.service.ts, knowledge.controller.ts |
| 3 | Contract path /knowledge/lessons, schema KnowledgeLessons, history line | openapi 24775 listKnowledgeLessons; 0.15.8603 history line |
| 4 | Web: api/knowledge.ts, components/Knowledge.tsx, pages/library/Knowledge.tsx, Library tab, Site Lessons tab, System values card, handler, EN/AR | pages/library/Knowledge.tsx exists; components/Knowledge.tsx (listed via grep) |
| 5 | Tests knowledge.rules.test.ts and Knowledge.test.tsx | apps/api/test/knowledge.rules.test.ts; apps/web/src/components/Knowledge.test.tsx |
