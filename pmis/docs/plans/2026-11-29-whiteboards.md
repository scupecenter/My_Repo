# Whiteboards, a sticky-note canvas (N-096, C-107)

Migration 8043 (db/sql/202701021500_whiteboards.sql), contract 0.15.8043. Additive only. Design to confirm with Ahmed: the report line C-107 (Mind-map / whiteboard canvas for rollout planning sessions, Screens setting) is short, so this is the reading.

- **Data**: `whiteboards` (title, version, hidden flag), `whiteboard_notes` (text, colour, x, y, parent note, version, hidden flag). RLS on both, KEPT by `data_reset_plan()`, `pmis_reset_owner` grant. Setting `whiteboard.canvas` {enabled true, max_notes 200}. Menu key `library.whiteboards`.
- **Rights**: everyone signed in reads. Writing and hiding need `documents.edit` (existing; nothing widened). The settings need a System Admin (reason, step-up, audited).
- **Screen**: Library > Whiteboards. Notes are dragged or moved with the arrow keys (Shift for bigger steps); a note can branch from another (a line is drawn); colour; hide, never delete. Stale saves are refused (412). Internal only, no public link.
- **Settings**: Settings > Screens > Whiteboard (switch, most notes per board). EN and AR, RTL for the page; the canvas itself stays left to right.
- **Tests**: API test `test/whiteboards.test.ts`, web `Whiteboards.test.tsx`, Playwright `e2e/whiteboards.spec.ts` (EN/AR).
- **Not built**: live co-editing, export to image, sharing by link.
