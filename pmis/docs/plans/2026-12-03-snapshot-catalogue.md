# Plan: Snapshot catalogue and manual snapshots (U-10)

1. Migration 3951 and mirror: table `snapshots`, append-only trigger, closed RLS, three functions, data reset patch.
2. API: controller and service under `apps/api/src/settings/`, routes GET list, GET one, POST.
3. Contract: version note 0.15.3951, paths, schemas (prefix Snap, `SnapshotKind` already exists for the dashboard); regenerate `schema.d.ts`.
4. Web: page and `SnapshotPicker`, section `data/snapshots`, English and Arabic wording, where-used, mocks, route lists.
5. Tests, docs, HANDOVER row, changelog fragment.
