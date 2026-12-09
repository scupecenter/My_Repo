# Plan: feature flags list (Settings review item 25)

1. Contract: `GET /settings/feature-flags` and the `FeatureFlags` schema in `contracts/openapi.yaml`; regenerate `schema.d.ts`.
2. API: `FeatureFlagsService` reads `settings` (boolean values, objects with a boolean `enabled`) and `ui_features_json()` sections with `enabled`. Admin view check first. No migration.
3. Web: `api/featureFlags.ts`, `pages/settings/FeatureFlags.tsx`, Data tab section `flags` (admin only), "where used" text, EN and AR names for the known flags.
4. Mocks and hybrid list: handler in `handlers.settings.ts`, entry in `realApi.ts` and in the `localSignIn.test.tsx` list, same order.
5. Tests: web `featureFlags.test.tsx` (list, filters, links, no edit control, 403, EN/AR labels match); API `feature-flags.test.ts` (CI only).
6. Switch from the list (follow-up, approved 2026-12-03): contract `PUT /settings/feature-flags/{key}` with If-Match; service `set` (new key `admin.feature_flags` edit, no profile holds it; only `ui.features.<section>`; closed body {enabled, reason}; write through `admin_set_ui_features`); catalogue entry; web `useSetFeatureFlag`, a switch per editable row with a reason dialog (shown when admin or when `admin.feature_flags` edit and `admin.settings` edit are both held), EN/AR strings; mock PUT handler mirroring the API's check order (If-Match, closed body, key, existence, version); tests web (`featureFlags.test.tsx`) and API (`feature-flags.test.ts`, CI only).
