# Plan: assignment module keys (gap 33)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Spec: `docs/specs/g33-assignment-module-keys.md`. No migration.

1. `unknownModuleKeys()` beside `customModuleKeys()` in `permissions/custom-modules.ts`.
2. Guard in `tryAssign` and `tryUpdate`; `unknownModules()` read in the assignments service and controller.
3. Contract path, schema.d.ts, mock handler, route lists.
4. Tests (file checks), docs, Arabic changelog fragment, handover and relations-map lines.
6. Web: `useUnknownAssignmentModules` hook, notice on the Assignments page, en and ar strings, test.

## Done (verified 2026-12-09)

- unknownModuleKeys() in apps/api/src/permissions/custom-modules.ts
- guard applied in assignments.service.ts (lines 144, 307)
- unknownModules endpoint (controller lines 18-19, service line 137)
- useUnknownAssignmentModules in api/admin.ts (line 31) with notice on Assignments.tsx (testid assignments-unknown-modules)
- docs/specs/g33-assignment-module-keys.md
