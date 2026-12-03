# U-13: one personal state store

Source: the unification review (`unification-opportunities-2026-12-02.md`, U-13). Build released by the owner through the main agent on 2026-12-03 15:37.

## What it is
One server store for a person's own display state, so favourites, recents, pins, widths and similar choices follow them to a second device. Today about 20 localStorage keys (nav favourites, recents, collapsed, width, record pins, recents, seen, site layout, theme, brand, locale, dashboard prefs, filters, export format, log views, copy link, scroll) and 8 per-user tables each have their own helper (`lib/localPref.ts`, `sidebarPrefs.ts`, `dashPrefs.ts`, `homePref.ts`, `tablePrefs.ts`, `viewPreference.ts`).

## Exact objects (listed for review)
- Table `user_state(user_id, key, value jsonb, version, updated_at)`, primary key (user_id, key). Key `^[a-z0-9][a-z0-9._:-]{0,79}$`, value at most 64 KB, at most 200 keys per person.
- Row level security: ENABLE and FORCE. One SELECT policy: `app_is_seeding() OR user_id = app_actor()`. One seeding-only write policy. No INSERT, UPDATE or DELETE policy for the app role.
- Grants: `SELECT` on the table and `EXECUTE` on `user_state_list`, `user_state_get`, `user_state_put`, `user_state_delete`, `user_state_reset` to `pmis_app` only. `PUBLIC` has nothing. `pmis_reset_owner` gets SELECT, UPDATE like the other kept tables.
- Doors are security definer and act only on `sv_actor()`; no door takes a user id.
- API: `GET /me/state`, `GET|PUT|DELETE /me/state/{key}`, `POST /me/state/reset`. Signed in is the only requirement.
- No new permission key, no role, no visibility change, no audit row (display state of the person, like `dash_user_layouts`).
- Data reset: the table is KEEP, next to `saved_views`.

## Web
`usePersonalState(key, fallback)` in `lib/personalState.ts`: local first (same localStorage, key `pmis.ps.<key>`), adopt the server value when there is one, write local at once and to the server after 500 ms with the version it read, one retry after a 412. `resetPersonalState(prefix)` is the "reset my view" call.

## Not in this PR
Moving the 20 keys onto the hook. That goes one family at a time (nav, then dashboard, then records), each with its own parity check, so no screen changes behaviour here.

## Tests
`apps/api/test/user-state.test.ts` (own rows only, 412, key and size checks, no write grant, no PUBLIC execute, RLS forced; needs the database, runs in CI), `lib/personalState.test.tsx` (hook and reset).
