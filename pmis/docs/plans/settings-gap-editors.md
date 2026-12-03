# Plan: Settings > Data > Other settings (migration 3990)

1. Migration 3990 + byte-identical mirror: `settings_str_array_ok`, ten doors, guarded-key triggers, grants. `check-mirrors.sh` passes.
2. API: `settings-gap.controller.ts` + `settings-gap.service.ts`, registered in app.module. openapi.yaml paths + GapSettings/GapStringListBody/GapDaysBody schemas; schema.d.ts regenerated.
3. Web: `api/settingsGap.ts`, `pages/settings/SettingsOther.tsx`, data-tab section `other` (adminOnly) + route, i18n en/ar, WHERE_USED.
4. Mocks: gap-state + GET + ten PUTs in handlers.settings.ts (same check order as the API), hybrid pass-through lines.
5. Tests: `settingsOther.test.tsx` (5, local run green), `settings-gap.test.ts` (API, CI-only: no local PostgreSQL). Neighbour suites green: settingsHub, settingsIndex, settingsSearch, realApiCoverage (13), featureFlags (6), i18n missingKeys + arOrphans. Scoped tsc over the changed files clean; the full-repo tsc needs more than the sandbox window, so CI runs it.
6. Stacked on feat/settings-feature-flags (#2043).
