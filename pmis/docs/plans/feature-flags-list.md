# Plan: feature flags list (Settings review item 25)

1. Contract: `GET /settings/feature-flags` and the `FeatureFlags` schema in `contracts/openapi.yaml`; regenerate `schema.d.ts`.
2. API: `FeatureFlagsService` reads `settings` (boolean values, objects with a boolean `enabled`) and `ui_features_json()` sections with `enabled`. Admin view check first. No migration.
3. Web: `api/featureFlags.ts`, `pages/settings/FeatureFlags.tsx`, Data tab section `flags` (admin only), "where used" text, EN and AR names for the known flags.
4. Mocks and hybrid list: handler in `handlers.settings.ts`, entry in `realApi.ts` and in the `localSignIn.test.tsx` list, same order.
5. Tests: web `featureFlags.test.tsx` (list, filters, links, no edit control, 403, EN/AR labels match); API `feature-flags.test.ts` (CI only).
6. Later, outside this item: editing a flag (needs a new key and its own approval).
