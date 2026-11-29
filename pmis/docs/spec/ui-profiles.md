# Favourite UI profile (migration 0881, contract 0.15.881)

Owner decision as relayed by the coordinating agent (2026-11-29, option 1): build it fully. A person saves the display choices of a browser under a name, makes one the favourite, switches between them, renames and deletes them; each person's profiles are kept on the server for them, and an admin can set a default.

- A profile holds twelve choices: the six comfort switches (`copy_link`, `skip_link`, `peek_keys`, `filter_folders`, `table_options`, `remember_scroll`), `celebrate`, `swipe`, `nav_icons`, `nav_auto`, `motion` (`auto`, `reduced`) and `site_layout` (`list`, `row`, `timeline`). It stores only the choices the person made.
- Table `user_ui_profiles` (RLS: own rows only; KEEP in `data_reset_plan()`; `pmis_reset_owner` grant). At most 20 active per person, names unique per person among the active ones, one favourite. "Delete" hides the row (never removed).
- `GET/POST /ui-profiles`, `PATCH /ui-profiles/{id}`, `POST /ui-profiles/{id}/archive`: the caller's own only.
- Admin default: guarded setting `ui.profile_default`, `GET/PUT /settings/ui-profile-default` (System Admin, reason, step-up, If-Match, audited `ui_profile_default_update`). It holds the six choices that are not comfort switches (those keep `/settings/comfort-defaults`).
- Order that decides what a person sees: their own choice, their favourite profile (applied once per tab session after sign-in), the admin default (fills only what the browser has not set, once per version), the built-in value. Applying writes the same browser keys the screens already read, so no screen changed; the page reloads once when something changed.
- Settings > Screens > Interface: "My UI profiles" (save, switch, favourite, replace with current, rename, delete, back to the defaults) and "Default profile for everyone" (System Admin).
- No data, mail, notification or permission change. Nothing runs on a timer: a person presses the button.
- Strings: `uiprof.*` (EN/AR). Tests: `UiProfiles.test.tsx`, `apps/api/test/ui-profiles.test.ts`, `e2e/ui-profiles.spec.ts`.
