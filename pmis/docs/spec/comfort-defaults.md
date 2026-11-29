# Comfort switches: admin default and own choice (migration 0876)

Owner decision (2026-11-29, option 3): for the five small display features (`copy_link`, `skip_link`, `peek_keys`, `filter_folders`, `table_options`; N-069, N-071, N-083, N-089 and the copy-link button) an admin sets the default in Settings, and each person can still change it for their own device ("On this device").

- Setting `ui.comfort_defaults`, a JSON object with the five switches, all on. Guarded key, written only through `admin_set_comfort_defaults` (System Admin, reason, step-up, If-Match, audited `comfort_defaults_update`).
- GET and PUT `/settings/comfort-defaults`. Everyone signed in reads it. The PUT sends only the switches to change.
- Order that decides what a person sees: their own choice for this device, else the admin default, else on. `Use the default` removes the own choice.
- The shell reads the default once after sign-in (`ComfortDefaultsSync`) and hands it to `lib/uiExtras.ts`. The screens keep using `useExtra` and `getExtra`, so no screen changed.
- Additive. No table, no permission change, no data. Nothing is on a timer.
- Strings: `ui.comfort_*`, `ui.extra_default`, `ui.extra_own`, `ui.extra_reset` (EN/AR).
- Tests: `ComfortDefaults.test.tsx`, `apps/api/test/comfort-defaults.test.ts`, `e2e/comfort-defaults.spec.ts`.
