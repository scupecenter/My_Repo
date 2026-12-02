# S23: the organization default language (settings deep review item 23)

Status: built. Migration `3913_language_default` (mirror `db/sql/3913_language_default.sql`), contract 0.15.3913.

## Why
The interface language (and with it the direction, right-to-left for Arabic) had no organization default: every screen started in the
code language until the person picked one. The review asks for the language as an Identity default, reusing the appearance framework.

## What
One new appearance dimension `language` (`default`, `ar`, `en`; built-in `default` = as before):

- **Organization default.** Settings > Identity lists Language beside the other defaults; the organization default reaches every
  signed-in user through the effective appearance the session already carries (`ui_effective_prefs`, granted to `pmis_app` since 0241).
- **Personal choice.** My profile > Appearance lists Language like every other dimension (the personal-choice lock of Identity
  applies to it exactly as to the others). The top-bar language button now writes the dimension too (next to the `locale` column it
  always wrote), so a choice made there wins over the organization default on every device; while the admin locked the personal
  appearance the button keeps working through the column alone.
- **Precedence.** A language chosen in this browser (the top-bar button, `pmis.locale`) stays first; then a personal Arabic saved
  before the dimension existed (`users.locale = 'ar'` — the column default is English, so an Arabic there is always a real choice);
  then the dimension (personal, else the organization default); then the saved column, else the code language. A language that comes
  from the dimension paints without becoming a remembered choice of the browser, so a later organization change still reaches it.
- **No flash.** A browser without a choice starts in the cached appearance language (`pmis.appearance`) instead of the code language.

## Reuse, not new machinery
`ui_prefs_sanitize()`, `idm_update_own_profile()`, `admin_set_ui_identity()` and the audit read the options list, so the dimension is
accepted, validated, defaulted, locked and audited dimension-by-dimension with no further code. The migration patches
`ui_pref_options()` and `ui_pref_defaults()` in place, idempotently (the pattern of 0842).

## Out of scope / unchanged
The signed-out pages keep the login configuration default (0197). The light/dark theme, the design and the status colours are
unchanged. No table, column, setting key, endpoint, permission, role or grant change.
