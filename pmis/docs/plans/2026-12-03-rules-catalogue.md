# Plan: Rules registry (U-12 step 1)

1. Migration 3950 and its mirror: four read-only functions over the twelve rule stores; grants to `pmis_definer`; execute to the app role.
2. API: controller and service under `apps/api/src/settings/`, three GET routes, registered in `app.module.ts`.
3. Contract: version note 0.15.3950, paths, schemas; regenerate `schema.d.ts`.
4. Web: page `RulesRegistry.tsx` under Settings, Alerts; section key, route, English and Arabic wording, where-used entry, mock handlers, route lists.
5. Tests: API DB test, web test, localSignIn route list.
6. Docs: spec, customer page, HANDOVER row, changelog fragment.

Order of use: nothing depends on other items. Step 2 (shared dry-run and fire-log shape) is a later change.
