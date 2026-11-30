# UX-13: browser storage to the server

Why: a preference kept only in one browser is lost on a new device, a cleared browser or another profile, and it is not in any backup. Personal data that matters (notes, table layouts) moves to the server, per user, under row level security. No permission, role or security logic changes: every phase reads and writes only the caller's own rows.

## Phases (each its own PR, migration numbers 1400 to 1430)
1. Card notes (`pmis.dash.card_notes`). Table `dash_card_notes`, `GET /me/dashboard-card-notes`, `PUT /me/dashboard-card-notes/{card}`, `POST /me/dashboard-card-notes/import`. Migration 1400.
2. Per-screen table preferences (`pmis.table.*`): column order, width, density. Reuses the saved-views pattern.
3. Record memory and recent filters (`pmis.records.*`, `pmis.recentfilters.*`).
4. Small toggles through the existing `ui_prefs` frame (per user, org defaults in `ui_pref_defaults`, admin lock).
5. Consolidation: the duplicate keys (`pmis.motion`, `pmis.nav.icons`, `pmis.nav.auto`) read from the existing frames first, dual-write during the window; nothing is moved or deleted automatically (see the migration rule).

## Stays in the browser (6)
Session scroll positions, the maintenance-notice session flag, the offline outbox and IndexedDB snapshots, the PWA cache, the follow-my-device theme flag.

## Migration rule (every phase)
- Server first, and only for keys tied to a user. The user-scoped stores (card notes carry the user id inside; table prefs carry it in the key) are sent to an idempotent import on the first load after the release. A value already on the server is never overwritten (the server copy wins). Repeating the import, or doing it from two devices, changes nothing.
- Keys that carry no user id (`pmis.records.*`, `pmis.recentfilters.*`, the toggle keys, `pmis.motion`, `pmis.nav.*`) are NEVER sent to the server or deleted automatically: on a shared browser there is no way to know whose they are, and a user id found in another, scoped store is not evidence of ownership. They stay a read fallback until the person makes an explicit migration choice (mechanism: pending decision).
- During the migration window the old browser keys are still written alongside the server (dual-write), so a rollback of the web keeps working. Deleting them at all is a separate decision (the cleanup window), not part of any phase here.
- Bad or unknown entries are skipped and counted, never an error for the user.

## Phase 1 details
- Notes are 1 to 500 characters, one per user and card. An empty text removes the note. The card code is checked against the dashboard card catalogue.
- The note is still printed under the card on the one-card PDF.
- Data reset keeps the table (personal display preference, like `dash_user_layouts`).
- Migration numbering: `db/sql/1400_dash_card_notes.sql` and `apps/api/prisma/migrations/1400_dash_card_notes/migration.sql` are byte-identical and share the number, like recent migrations (for example 1290). `db/README.md` describes an older "mirror is one less" rule; CI only applies the migrations and does not check the number.

## Phase 2 details
- Table `user_table_prefs` (user, screen, prefs jsonb up to 16 kB), migration 1401, `GET /me/table-prefs`, `PUT /me/table-prefs/{screen}` (an empty object removes it), `POST /me/table-prefs/import`.
- One place in the web (`useTablePrefs` in `TableKit`) serves every table, so no screen changes. Reads: server prefs of the screen, else the browser copy. Writes: the browser copy (fallback until phase 5) and the server (400 ms after the last change, and on leaving the screen).
- The import sends only the screens the server does not have yet. The stored columns are always reconciled with the columns the user may see, so a column hidden by permission never appears.
- Saved views (`SavedViews`) are unchanged: they already live on the server and stamp the screen key.

## Phase 3 details
- Table `user_memory` (user, kind, data jsonb up to 16 kB), migration 1402. Kinds: `records` (pins, recent, seen, from `pmis.records.*`) and `recent_filters.<screen>` (from `pmis.recentfilters.<screen>`). `GET /me/memory`, `PUT /me/memory/{kind}` (an empty value removes it), `POST /me/memory/import`.
- `MemorySync` in the signed-in shell: when the server holds `records` it is the truth (the web takes it and saves each change 400 ms after the last one); when the server has nothing the app is local-only, exactly as before the feature. `lib/recordMemory` keeps its API, so the sidebar and the site page are unchanged.
- No automatic import: the `pmis.records.*` and `pmis.recentfilters.*` keys carry no user id, so on a shared browser there is no way to know whose they are. They are never sent to the server and never deleted automatically; they stay untouched until the person makes an explicit migration choice (the mechanism is a pending decision). A user id found in another, user-scoped store (card notes, table prefs) is not evidence of ownership for these keys.
- A record in the memory is only a link and a signature. The sidebar reads the same site endpoint as before, so a record the user may no longer see shows nothing new.

## Phase 4 details
- No table and no endpoint. Ten on/off dimensions join the appearance frame (`ui_pref_options()`, `ui_pref_defaults()`; migration 1403 patches both in place, as 0581 and 0842 did): `celebrate`, `swipe`, `availability`, `role_meaning`, `profile_preview`, `copy_link`, `skip_link`, `peek_keys`, `filter_folders`, `table_options`. Default `on` keeps today's behavior.
- They reuse the existing doors: `PATCH /me/profile` (ui_prefs), `PUT /settings/identity` (organization defaults) and the admin personal-choice lock. Organization defaults are visible in Settings > Identity; each switch keeps its own screen, so the Profile appearance list skips them.
- Web: `lib/toggles.ts` reads the cached effective appearance (server value), else the old browser key. `TogglesSync` pushes a change when the person flips a switch. A refused change (admin lock) is dropped and the effective value wins.
- No automatic move: the toggle keys carry no user id, so they are never sent to the profile or deleted automatically (shared browser). They stay a read fallback until the person makes an explicit migration choice (pending decision).
- Not moved (not toggles): `pmis.locale`, `pmis.theme` and the sign-in memory `pmis.login.remember` (needed before sign-in), the sidebar keys (`pmis.nav.*`, handled in phase 5 with the existing `sidebar` frame), `pmis.drawer.*`, `pmis.whatsnew.*`, `pmis.site.layout`, `pmis.palette.include_hidden`, `pmis.brand`, `pmis.identity.logo`.

## Phase 5 details (consolidation, no migration, nothing destructive)
- The three duplicate keys now follow the frames that carry the same setting, without moving or deleting anything. `pmis.motion`: the appearance `motion` dimension wins; the key is still written alongside (dual-write) and `reduced` from either source is honored. `pmis.nav.icons`: the `rail` menu style wins, the key is the fallback and is still written. `pmis.nav.auto`: `sidebar.mode`, then the menu style, then the key, still written.
- Changing a setting writes both places (the profile and the browser key), so a rollback of the web during the window keeps the data and the behavior.
- Reading is server-first everywhere (table prefs fall back to the column defaults only when neither the server nor this browser has a value).
- NOT in this phase, pending explicit decisions: any import or move of the unscoped keys, any deletion of a browser key, stopping the dual-write. The transition mechanism (a per-person explicit migration choice, and an organization-level cleanup switch for after the window) is a pending decision; the options are with the reviewer.
