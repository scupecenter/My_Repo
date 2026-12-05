# Free text to Settings lists (FINAL-S3, migration 1153)

Four register fields held typed text where the values are a short set. They are now `list` fields on a catalogue in Settings > Registers > Lists:

| Field | List | Values | Other values |
| --- | --- | --- | --- |
| warehouse `exit_kind` | QuarantineExitKind | repaired, written_off, returned_to_supplier | not allowed (closed set the stock postings read) |
| hlc `internal_fiber_team` | FiberTeam | starts empty, add the team names | allowed |
| lessons_learned `applied_to` | LessonAppliedTo | CW, TE, Both, All programme | allowed |
| deliverables `gate_code` | DeliverableGate | starts empty, add the gate names | allowed |

Existing values stay as typed; nothing is rewritten. The migration is idempotent and raises if a field is missing.

Not changed: car_dispatcher site and vehicle (pickers exist), meetings attendees (`attendee_users` is already a user picker), deliverables `task_code` (needs a task picker type: follow-up).
