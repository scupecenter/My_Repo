# Plan: Config versions (U-11)

1. Migration 3952 and mirror: table, guard trigger, closed RLS, doors, reads, data reset KEEP patch.
2. API: controller and service (`jsonDiff` included), routes registered in `app.module.ts`.
3. Contract: version note 0.15.3952, paths, schemas; regenerate `schema.d.ts`.
4. Web: `ConfigVersionsPanel` and page, section `data/config-versions`, English and Arabic wording, where-used, mocks, route lists.
5. Tests, docs, HANDOVER row, changelog fragment.
6. Later: each new configuration kind mounts the panel with its own kind and key.
