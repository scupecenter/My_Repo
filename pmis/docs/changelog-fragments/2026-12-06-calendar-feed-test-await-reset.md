## 2026-12-06: calendar feed test waits for the limiter reset

### Changed
- Test only (`apps/api/test/calendar-feed.test.ts`): the AI-3 test now awaits `limiter.reset()` (it is async), so the next request no longer races it and gets 429. No product change.
