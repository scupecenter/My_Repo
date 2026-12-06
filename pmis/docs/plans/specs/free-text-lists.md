# Free text to Settings lists (FINAL-S3)

Status (checked against main 2026-12-04): built, code found: `db/sql/1503_free_text_to_lists.sql`, `apps/api/test/free-text-lists.test.ts`.

Migration 1503 (mirror `db/sql/1503_free_text_to_lists.sql`). Additive: three list catalogues with seeded values, three fields switched from text to the existing list picker (0056, Settings > Lists). No table, route, grant or permission change.

| Field | List | Rule |
| --- | --- | --- |
| lessons_learned.applied_to | LessonAppliedTo | open: another value is accepted as typed with the `list_other` warning |
| warehouse.exit_reason | WarehouseExitReason | open, same rule |
| warehouse.exit_kind | WarehouseExitKind | open, seeded with repaired, written_off, returned_to_supplier; the API enum and the stock rules (0066) are unchanged |

WarehouseExitKind is open on purpose: the quarantine exit writes its own wording into the record ("Repaired back to stock" and its two siblings, Q270) and the submit guard compares that wording (0066), so a closed list would refuse the document's own values. The real kinds stay closed at the endpoint and in `wh_movements.exit_kind`. A seeded label must never repeat the document's wording, or the picker would rewrite the record's value to the code.

Values already typed in records are seeded as choices, so no saved value becomes invalid. Suggestions are seeded editable and can be switched off in Settings.

Migration 4096 (mirror `db/sql/4096_hlc_fiber_team_list.sql`) adds the part 1503 left out: `hlc.internal_fiber_team` becomes the open list FiberTeam, seeded with the team names already typed in HLC records (test `hlc-fiber-team-list.test.ts`).

Already done, not touched: deliverables task_code and gate_code (1089, pickers over the task definitions and the phase gates), car booking vehicle (1088), meetings attendees (0056).
Rollout: lessons learned and warehouse (quarantine exit). Does not apply to other text fields.
