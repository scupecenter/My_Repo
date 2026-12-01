# Free text to Settings lists (FINAL-S3)

Migration 1503 (mirror `db/sql/1503_free_text_to_lists.sql`). Additive: three list catalogues with seeded values, three fields switched from text to the existing list picker (0056, Settings > Lists). No table, route, grant or permission change.

| Field | List | Rule |
| --- | --- | --- |
| lessons_learned.applied_to | LessonAppliedTo | open: another value is accepted as typed with the `list_other` warning |
| warehouse.exit_reason | WarehouseExitReason | open, same rule |
| warehouse.exit_kind | WarehouseExitKind | closed: repaired, written_off, returned_to_supplier; only the EN/AR label is edited, the API enum and the stock rules (0066) are unchanged |

Values already typed in records are seeded as choices, so no saved value becomes invalid. Suggestions are seeded editable and can be switched off in Settings.

Already done, not touched: deliverables task_code and gate_code (1089), car booking vehicle (1088), hlc team (1111 in the S2 chain), meetings attendees (0056).
Rollout: lessons learned and warehouse (quarantine exit). Does not apply to other text fields.
