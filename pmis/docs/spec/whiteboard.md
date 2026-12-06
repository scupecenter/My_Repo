# feat(whiteboard): personal visual canvas (FT-37, migration 8075, contract 0.15.8075)

Status: BUILT as a ready PR from main. Product: Telecom Site Delivery Workspace.

The whiteboard (FT-37). Migration 8075, db/sql 8075, contract label 0.15.8075.

Default reading of the master row
- The FT-37 master row says only "visual canvas/whiteboard". Read in full as: a personal visual canvas page
  where a signed-in user draws freehand (pen, line, arrow, rectangle, ellipse, text), saves the drawing under a
  title, and reopens it later. Personal because the master names no sharing, audience or approval flow, and the
  rule (the fullest and most precise reading with every feature and setting) adds the rest: multiple saved boards
  per person, a feature switch in Settings, EN/AR, mock handlers and tests.

What it adds
- Page `/whiteboard` (menu: Work, pen icon, EN "Whiteboard" / AR "السبورة"): SVG canvas, tools pen, line, arrow,
  rectangle, ellipse, text; undo, clear, save, reopen from the board list, archive. At most 60 active boards per
  person, titles unique per person among the active ones, the drawing at most 64 KB and 2000 elements.
- API `/whiteboards` (every signed-in user, own boards only): list, open, save (create or update), archive, and
  the settings state. The admin door `PUT /whiteboards/settings` flips the feature (System Admin or an
  all-regions settings delegate, reason, step-up, If-Match, audited `whiteboard_enabled_update`).
- Setting `whiteboard.enabled` (default on: the whiteboard needs no external activation), one settings row,
  guarded by `settings_guarded_keys` triggers; changed only through `admin_set_whiteboard_enabled`. While off,
  saving fails `feature_disabled` (409) and the menu entry hides; the boards stay stored.
- Table `user_whiteboards` with RLS: a board is the caller's own, nobody else sees it, nothing shared or public.
  Archived, never deleted.
- EN/AR strings, mock handlers (`handlers.whiteboards.ts`), tests: API (`whiteboards.test.ts`) and web
  (`pages/whiteboard.test.tsx`).

Choices
- Personal, not shared: the master row names no collaboration, so a board belongs to its author alone (RLS by
  `app_actor()`), like the personal record templates (0741).
- The drawing is one JSON document (`doc.elements[]`) under a size cap; the server stores it without reading the
  shapes, so new client tools need no migration.
- No new permission key: any active user draws while the feature is on; the switch is the only door.
- Numbers checked free vs main and all open PRs at push time. Additive migration only.

Held for the owner's explicit yes (build ready, merge held): the new table `user_whiteboards` and the new
setting key `whiteboard.enabled`.

Verification: web and api tsc clean, whiteboards tests pass locally (API against a scratch Postgres). CI is the gate.
