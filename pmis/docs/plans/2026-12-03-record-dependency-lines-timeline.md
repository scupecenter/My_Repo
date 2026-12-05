# Plan: dependency lines between timeline records (DAY1-49)

1. `apps/web/src/lib/timelineDeps.ts` (pure): `recordAnchorDay` (approval else creation) and `buildRecordDeps` (declared links + visible rows to segments; id or entity id match; self/empty/off-screen skipped; one line per pair; backwards flag).
2. `RegisterTimeline` (RegisterViews.tsx): the Dependencies button (`?deps=1`, off by default), the SVG overlay over the rows (row height pinned at 29px while on), the empty note, hover titles; EN + AR strings.
3. Tests: the pure builder (placement, matching, flags, skips, dedupe) and the component (off by default, lines by id and entity id, toggle, empty note).
4. No API, migration or permission work; CI runs the suites.
