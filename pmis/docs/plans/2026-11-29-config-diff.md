# Configuration changes, config diff (N-095, part 3)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

## What it does
Settings, Data, Configuration changes (System Admin only). A read-only list of the audit rows of the settings (entity type setting), newest first. Each row shows the setting key, who, when and the reason, and one line per changed field: added (+), removed (-) or changed (~, old -> new). A filter narrows the list to one setting key.

## Reused
GET /audit-log with entity_type=setting, with the rights and the hash-chained rows it already has. The diff is computed in the browser (lib/configDiff.ts). Nothing is stored or changed.

## Limits
It shows what the audit log recorded. A setting whose change was not audited shows nothing. Long values are cut at 160 characters.

## Tests
Web (ConfigChanges.test.tsx, configDiff.test.ts) and browser spec config-changes.spec.ts (EN, AR, 390px phone).

## Done (verified 2026-12-09)

- lib/configDiff.ts
- ConfigChanges.test.tsx
- e2e/config-changes.spec.ts
