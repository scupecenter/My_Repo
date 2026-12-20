# Settings Basic / Advanced mode (N-051)

Status (checked against main 2026-12-04): built, code found: migration 0842, `apps/web/src/pages/settings/TrainingMode.tsx`, `settingsMode.test.tsx`.

One more appearance dimension, `settings_mode` (`basic` | `advanced`, default `advanced`), in the existing framework (ui_pref_options, ui_pref_defaults, organization default, personal-choice lock, audit). Additive migration 0842 (mirror db/sql/842) patches the two functions in place, like 0581. `SETTINGS_TABS` gets `advanced?: boolean` (data, security, identity). Settings header toggle uses PATCH /me/profile. No permission logic touched. Test: `pages/settingsMode.test.tsx`, API test in `ui-identity.test.ts` (runs first in CI). Open: the tab choice is a proposal for the owner to confirm.
