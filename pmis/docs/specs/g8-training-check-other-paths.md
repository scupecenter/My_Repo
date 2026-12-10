# G-8 (b): the training check on the other ways a person becomes a holder

Status: draft. Stacked on #1874 (Settings screen) on #969 (migration 1147).

## What
The same check as the lead hand-over (`training_gaps()`, setting `training.assignment`) now also runs when:
- role assignments are made in bulk or copied (`POST /assignments/bulk-assign`, `POST /assignments/copy`, not a dry run). Regions and sites come with the role, so site and region assignments are covered here;
- Matrix cells are saved (`PATCH /matrix`): only assignees the Matrix does not already have (a person, the members of a group, the holders of a role).

## Behaviour
- Setting never saved (version 0, a fresh install): no check. Behaviour is unchanged until an administrator saves Settings > Workflow > Training check.
- Saved, warn on (default), block off (default): the first answer is 409 `training_warning`; the same request with `training_ack: true` goes on. The screens show the warning and the same button then reads "assign anyway" / "publish anyway".
- Block on: 422 `training_missing`, whatever `training_ack` says.
- Both off: no check. A preview (dry run) is never held back. A read only; eligibility is not changed.

## Workflow engine first holder
The first holder of a task is not chosen by a person: the engine takes it from the Matrix cell. The check therefore sits where the cell is saved (above). Claiming a task is the person's own act and is not held back.

## Objects
No migration, table, permission key, policy, role or grant. API: `training-check.ts` (shared helper), optional `training_ack` on three request bodies, openapi 0.15.2002, schema.d.ts, EN/AR string `matrix.publish_anyway`.

## Tests
API: bulk-assign test in `assignments.test.ts` (none until saved, 409, dry run, ack, block 422, setting restored). Copy and Matrix paths use the same helper and have their own tests (assignments.test.ts, matrix.test.ts). Nothing was run locally; CI is the gate.
