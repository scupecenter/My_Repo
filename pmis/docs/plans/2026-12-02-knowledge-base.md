# Plan: Knowledge Base (N-135)

1. Migrations 2730 (tables, helpers, readers, writers, data-reset keep), 2731 (setting and its door), 2732 (nav key, search rows, audit row). db/sql and prisma copies byte-identical.
2. API module `knowledge-base` (service, controller), search group `knowledge`, OpenAPI paths and schemas, regenerated web types.
3. Web: `api/knowledgeBase.ts`, `pages/KnowledgeBase.tsx`, `lib/markdown.tsx`, `components/ScreenHelp.tsx`, Settings section, nav entry (hidden while off), English and Arabic strings.
4. Tests: markdown safety (web), API integration test, nav catalogue test.
5. Not run locally: API type-check and the database tests (no API dependencies in the sandbox). CI is the check.
