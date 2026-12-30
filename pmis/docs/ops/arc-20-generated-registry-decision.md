# ARC-20 generated registry: phase 1 decision

Status: decided for phase 1. This record is the official phase 1 position
inside this carrier; it does not reopen the decision.

## Decision

- ARC-20 uses a generated registry as the phase 1 mechanism.
  `pmis/tools/checks/gen-modules.mjs` scans the area provider bundles and
  generates `pmis/apps/api/src/modules.generated.ts`
  (`AREA_CONTROLLERS` / `AREA_PROVIDERS`). Its `--check` mode fails when the
  generated file is stale, so the registry is regenerated, never hand-edited.
- `app.module.ts` imports the area bundles from that one generated file.
  Mounting order is unchanged; per-area module restructuring is not part of
  phase 1.

## Boundaries recorded with this decision

- ARC-09 is external to this carrier: its remaining items live outside this
  change and are not decided or implemented here.
- ARC-05 is reserved until the database is frozen after merge. No baseline
  generation or migration folding is performed in this carrier before that
  freeze; only the ordering and naming guards already present apply.

## Consequences

- Adding or removing an area bundle means regenerating the registry and
  committing the generated file with the change.
- A stale generated registry is a check failure, not a manual merge edit.
