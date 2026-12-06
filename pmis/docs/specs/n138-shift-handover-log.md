# [DRAFT-SPEC] N-138 Shift Handover Log

Status: spec + plan in this draft PR; the build follows on the same branch. New branch from main (8afa0955); migrations 2830-2859 only (re-scanned against all remote tips before every push).

## Requirements (from the build assignment received from Main at 16:08)
- Digital shift log linked to the site: end-of-shift notes that the next shift reads and confirms, with notifications.
- Independent of attendance (no dependency on Connect M4; may complement it later).
- Everything configurable in Settings with an on/off switch, default OFF.
- Reuse existing machinery, no duplicates. Premium UI that works on phones. EN + AR i18n.
- No permission/security changes: new tables/keys/grants are listed in the PR body for the owner.

## Design (to build)
### 1. Data (migration 2830_shift_handover.sql)
- `shift_handovers`: id, site_id (FK sites), region_id (denormalized for RLS, maintained by trigger like task_checklist), author_id, shift_date (date), shift_label (text, from Lists catalogue ShiftLabel: morning/evening/night, admin-editable, allow_other), notes (text), status ('draft','submitted'), submitted_at, created_at/updated_at, hidden (soft void, like time_entries).
- `shift_handover_confirms`: id, handover_id (FK), user_id, confirmed_at, unique (handover_id, user_id). One row per reader confirmation.
- RLS mirrors 887_task_checklist: `app_region_read` policy + `wf_backstop`-style trigger, definer door functions `shift_handover_view(region_id)`, `shift_handover_edit(region_id)` with the region view/edit checks; web and API only ever go through the doors.
- Byte-identical mirror `db/sql/2830_shift_handover.sql` = `apps/api/prisma/migrations/2830_shift_handover/migration.sql`.

### 2. API (apps/api/src/shift-handover/)
- shift-handover.controller.ts + service.ts, registered in app.module.ts.
- GET /sites/:siteId/shift-handovers (list, newest first, paginated), POST (create draft or submit), PUT /shift-handovers/:id (edit while draft; submit), POST /shift-handovers/:id/void, POST /shift-handovers/:id/confirm (idempotent).
- Notification on submit: to the site's next-shift readers (site team members on the region, excluding the author), reuse the existing notifications machinery (notifications.service pattern, kind shift_handover); confirm is silent except an optional receipt to the author.
- All reads/writes through the door functions; feature gated server-side by the setting (404/disabled response when OFF).

### 3. Web (apps/web/src/pages/ShiftHandover.tsx)
- Site-scoped section "Shift Handover" (سجل تسليم الوردية) on the site page (existing section pattern), plus a standalone route for phone use.
- List of entries with confirm state; "End of shift note" composer (shift date + label dropdown + notes); unread-for-me badge; confirm button per entry; mobile-first layout reusing existing card/list components.
- realApi.ts + mock handlers (handlers.settings-style mock entries), schema.d.ts regenerated from openapi.yaml.

### 4. Settings
- Settings > Sites (existing section): shift_handover.enabled (on/off, default OFF), shift_handover.notify_on_submit (on/off, default ON when feature on), shift_handover.require_confirm (on/off, default ON). Quick-access link from the Shift Handover section to that Settings section (Card-aside pattern).
- Settings > Lists (existing): ShiftLabel catalogue.

### 5. Docs
- HANDOVER.md table row, README/relations-map rows, openapi.yaml Versions entry + regenerated schema.d.ts, Docs line + Arabic changelog in the PR body. CHANGELOG.md and info.version untouched.

## Plan (build order)
1. Migration 2830 (+ mirror) and Prisma schema models.
2. API module + doors wiring + tests.
3. Web page + realApi + mocks + i18n (EN/AR) + tests.
4. Settings wiring + Lists catalogue + docs rows + openapi.
5. Draft PR: spec, plan, new tables/keys/grants list, docs lines.

## Rules
Additive migrations only; non-force pushes (max 5 per 20 min); no permission widening (visibility is not permission); EN/AR; API + web tests; migration numbers re-scanned against all remote tips right before each push (claimed range 2830-2859); CHANGELOG.md and HANDOVER.md history untouched except the additive HANDOVER row; no half features - draft PR only when the whole slice works.
