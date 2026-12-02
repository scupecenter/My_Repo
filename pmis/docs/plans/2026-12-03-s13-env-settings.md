# Plan: environment settings list

Spec: `docs/specs/s13-env-settings.md`. No migration, contract 0.15.3271.

1. API `apps/api/src/settings/env-settings.ts`: the static catalogue (name, group, required, secret) and `envSettingsList()` computing `set` from `process.env`. Service (System Admin check via `AccessService.isSystemAdmin`) and controller `GET /settings/env`; registered in `app.module.ts`.
2. Contract: path and `EnvSetting`/`EnvSettings` schemas; `schema.d.ts` regenerated (60 added lines, nothing else changed).
3. Web: `api/envSettings.ts` hook, an "Environment settings" card on the System health page grouped like the catalogue, EN and AR keys, MSW handler in `handlers.p9.ts`, `realApi.ts` row, tests in `SystemHealth.test.tsx`.
4. Docs: this spec, the plan, the customer page, the handover line.

Reuse: the existing admin gate (`AccessService.isSystemAdmin`, the mail-policy pattern), the System health page and its mocks. No table, no key, no permission, no migration.
