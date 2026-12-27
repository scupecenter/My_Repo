# Plan ENG-27: shared comment engine

1. Audit (docs/specs/eng27-comment-engine.md).
2. Migration 3120: switch `comment_engine` in ui.features, off.
3. Migration 3121: `comment_post`, one door for tasks and register records.
4. API: `comments/comment-engine.ts`; both services call it.
5. Settings switch, EN and AR text, contract entry 0.15.3121.
6. Tests: parity test (same script switch off and on) in `comment-engine.test.ts`; switch test in `commentEngineSettings.test.tsx`.
