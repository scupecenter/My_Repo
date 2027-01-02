# Deep review item 20 — Landing page as an appearance dimension

Settings deep review item 20: the page opened after sign-in (the personal home screen, N-082) becomes a full appearance dimension with an organization default, instead of a per-user draft-store row only.

## Contract (0.15.4071, migration 4071)

- `home_screen` joins the appearance dimensions (`ui_pref_options()` / `ui_pref_defaults()`), as `settings_mode` did in 0842: no table, no door, no endpoint of its own. Values: `default` (the role home the app opened before) plus the key of every plain-route screen of the web navigation (66 screens today). Built-in default: `default`, so nothing changes until someone chooses.
- Everything already carried by the framework reaches it with no new code: personal choice (`PATCH /me/profile` `ui_prefs`, audited per dimension in `profile_updated`), organization default (Settings > Identity, `admin_set_ui_identity`, audited), the admin personal-choice lock (`identity.allow_user_choice`), the effective merge (`ui_effective_prefs`: own, else the organization default, else the built-in), and validation against the options list (422).
- A choice made before in the person's own draft store (`form.viewpref.home-screen`) is still honored until the next save; a save through the new path discards that stored row.

## Where it applies

- After sign-in and on `/` (components/Home): own choice, then the former draft-store choice, then the organization default, then the role home. Only a screen in the person's own menu counts; anything else falls back to the role home, as before.
- My profile > Appearance and Settings > Identity list the dimension like the others (they iterate the options list); the ready-made looks do not touch it, and choosing a look keeps the current landing page.
- Settings > Screens > Interface keeps its personal card (Settings is where the person expects it); the card shows the effective screen and, while the personal choice is locked, is read-only.
- `paint()` sets no attribute for the dimension: it is a navigation choice, not a visual token.

## Web and API

- Web: `lib/appearance.ts` (dimension, default, paint skip), `lib/homePref.ts` (resolution and the hook over `useMyProfile`/`useUpdateMyProfile`), `pages/settings/HomeScreenCard.tsx`, `pages/Profile.tsx` (preset keeps the choice), `pages/settings/Identity.tsx` (the built-in label of every dimension now uses its real built-in default, not a hard-coded `standard`), labels en/ar.
- API: `src/settings/ui-prefs.ts` (options + schema), contract history 0.15.4071, `UiPrefs.home_screen` enum, gen:api.
