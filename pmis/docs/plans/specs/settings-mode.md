# Settings Basic / Advanced mode (N-051)

Status (checked against main 2026-12-09): 5 of 6 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Open: owner confirms the tab choice. Missing: no owner confirmation recorded



One more appearance dimension, `settings_mode` (`basic` | `advanced`, default `advanced`), in the existing framework (ui_pref_options, ui_pref_defaults, organization default, personal-choice lock, audit). Additive migration 0842 (mirror db/sql/842) patches the two functions in place, like 0581. `SETTINGS_TABS` gets `advanced?: boolean` (data, security, identity). Settings header toggle uses PATCH /me/profile. No permission logic touched. Test: `pages/settingsMode.test.tsx`, API test in `ui-identity.test.ts` (runs first in CI). Open: the tab choice is a proposal for the owner to confirm.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | settings_mode dimension (basic / advanced, default advanced) in the appearance framework | lib/appearance.ts line 20; ui-identity.test.ts settings_mode test |
| 2 | Migration 0842 patches the two functions in place, with db/sql mirror | migration 0842_settings_mode |
| 3 | SETTINGS_TABS advanced flag (data, security, identity) | pages/settings/Settings.tsx line 135 |
| 4 | Header toggle uses PATCH /me/profile | Settings.tsx; pages/settingsMode.test.tsx |
| 5 | Tests: settingsMode.test.tsx and ui-identity.test.ts | both exist on main |
