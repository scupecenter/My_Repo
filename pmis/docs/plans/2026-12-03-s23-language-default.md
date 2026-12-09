# Plan: S23, the organization default language (settings deep review item 23)

1. Migration `4581_language_default` + byte-identical mirror: `ui_pref_options()` gains `language` (`default`, `ar`, `en`),
   `ui_pref_defaults()` gains `"language": "default"`; idempotent in-place patch anchored on the `settings_mode` entries.
2. API: `settings/ui-prefs.ts` lists the dimension (the doors are generic). Contract: `UiPrefs` gains `language`, history line
   0.15.4581; `schema.d.ts` regenerated.
3. Web: `lib/appearance.ts` paints the dimension through `paintLocale` (never an attribute, never over a browser choice);
   `i18n/index.ts` gains `paintLocale` and reads the cached appearance language at start; `Shell.tsx` applies the precedence and the
   top-bar button writes the dimension; `Profile.tsx` applies a saved language on Apply and restores the start language after a preview.
4. Identity and My profile pick the dimension up from `APPEARANCE_OPTIONS` automatically; i18n keys EN/AR.
5. Tests: `lib/appearance.test.ts` (sanitize, paint, the browser choice wins), `i18n/languageDefault.test.ts` (the first-paint fallback).
6. Docs: this plan, `docs/specs/s23-language-default.md`, `docs/customer/language-default.md`, the changelog fragment, the relations map.
