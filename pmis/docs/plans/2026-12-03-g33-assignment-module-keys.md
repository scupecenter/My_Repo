# Plan: assignment module keys (gap 33)

Spec: `docs/specs/g33-assignment-module-keys.md`. No migration.

1. `unknownModuleKeys()` beside `customModuleKeys()` in `permissions/custom-modules.ts`.
2. Guard in `tryAssign` and `tryUpdate`; `unknownModules()` read in the assignments service and controller.
3. Contract path, schema.d.ts, mock handler, route lists.
4. Tests (file checks), docs, Arabic changelog fragment, handover and relations-map lines.
6. Web: `useUnknownAssignmentModules` hook, notice on the Assignments page, en and ar strings, test.
