# Plan: gap 14, calendar feed kinds

Spec: `docs/specs/gap14-calendar-feed-kinds.md`. Migration 4130, contract 0.15.4130.

1. Migration (db/sql mirror, byte identical): seed and validation patched, five UNION ALL branches.
2. API: `FeedEvent.kind` union gains the five kinds; tests for the writer and the migration text.
3. Contract: five booleans in the `calendar_feed` section; schema.d.ts regenerated.
4. Web: five rows in Settings > Interface (EN and AR labels and hints), default state, mock validation.
5. Docs, Arabic changelog fragment, relations-map row.
