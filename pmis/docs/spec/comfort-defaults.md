# Comfort switches: admin default and own choice (migration 1622)

Scope (2026-11-29): for the six small display features (`copy_link`, `skip_link`, `peek_keys`, `filter_folders`, `table_options`, `remember_scroll`; N-069, N-071, N-083, N-089, the copy-link button and N-114) an admin sets the default in Settings, and each person can still change it for their own device ("On this device").

- Setting `ui.comfort_defaults`, a JSON object with the six switches, all on. Guarded key, written only through `admin_set_comfort_defaults` (System Admin, reason, step-up, If-Match, audited `comfort_defaults_update`).
- GET and PUT `/settings/comfort-defaults`. Everyone signed in reads it. The PUT sends only the switches to change.
- Order that decides what a person sees: their own choice for this device, else the admin default, else on. `Use the default` removes the own choice.
- The shell reads the default once after sign-in (`ComfortDefaultsSync`) and hands it to `lib/uiExtras.ts`. The screens keep using `useExtra` and `getExtra`, so no screen changed.
- Additive. No table, no permission change, no data. Nothing is on a timer.
- Strings: `ui.comfort_*`, `ui.extra_default`, `ui.extra_own`, `ui.extra_reset` (EN/AR).
- Tests: `ComfortDefaults.test.tsx`, `apps/api/test/comfort-defaults.test.ts`, `e2e/comfort-defaults.spec.ts`.

## N-114: remember the scroll position (`remember_scroll`)
- `components/ScrollMemory.tsx` (in the shell) stores the page scroll per address (path and query) in the tab's session storage, and on a Back move puts it back once the list is tall enough (it waits up to two seconds and stops if the person scrolls).
- The two lists that already kept their own inner scroll (Sites, the task grid) now follow the same switch.
- A new page opens as before; only Back restores. Nothing but a number is stored, and only in this tab.
- Tests: `components/ScrollMemory.test.tsx`, `e2e/scroll-memory.spec.ts`.

## Totals row (`totals_row`), migration 8461
- The grid totals row is the seventh switch. Migration 8461 widens `comfort_defaults_value()` and `admin_set_comfort_defaults()` to know it (on when missing, so nothing changes until an admin switches it off). `KEYS` in `comfort-defaults.service.ts`, `ComfortSwitches` in the contract, the mock and `ComfortDefaults.test.tsx` cover every key of `UI_EXTRAS`.
