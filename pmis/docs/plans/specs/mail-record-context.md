# The mail outbox carries the typed record context of its caller (links and relations gap 27)

Migration 4285, contract 0.15.4285. No table, no new right. The same field names are the shared shape the typed `notifications.entity_id` work (gap 17) reuses.

## What it is
A mail in the outbox knew its kind and its source, but not the record it was about. An admin reading the outbox could not open the register record or tell which task a notice belonged to.

## What changed
- `mail_outbox` gains `register_key` text, `record_id` uuid and `task_id` uuid, with a pair rule: a register key is stored only with a record id (`(register_key IS NULL) = (record_id IS NULL)`).
- The one writer of the queue, `mail_enqueue_internal`, is patched in place (the policy check of 0364 is kept): it reads `register_key`, `record_id` and `task_id` from the caller's source. A value that is not a uuid is dropped; a key without an id is dropped too, so the pair rule never refuses a mail.
- The writers name their context: a task notification mail carries `task_id` (`mail_on_notification`), a record event mail carries `register_key` and `record_id` (`outbound_on_register_record`), and `outbound_on_notification` carries `task_id` for a task notice.
- `mail_outbox_read` returns the three fields and filters by them (`task_id`, `register_key`, `record_id`); the admin endpoint `GET /admin/mail/outbox` takes the same query parameters. A bad uuid is 422 `validation_failed`, a filter pair with no match is an empty list, not 404.
- The Mail delivery screen links a record context to `/registers/{register_key}/records/{record_id}` (the same link every register link uses) and shows a plain "Task" label for a task context (no task route exists).

## What did not change
The outbox is a log: nothing is deleted, no mail flow, timing, retry or policy changes. Filters are optional; the list without them is as before. Every existing row reads as before (the three fields are NULL).

## Settings
None.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| Typed record context on `mail_outbox` from the callers | applied (the three fields, promoted by the door) |
| Pair rule key-with-id | applied (CHECK; a key without an id is dropped at the door) |
| FK on `to_user_id` and `created_by` to `users(id)`, `ON DELETE SET NULL` | applied (0182 pattern: NOT VALID, validated when no orphan, `_idfk` names) |
| FK on `task_id` to `task_instances` and on `record_id` to `register_records` | skipped: `mail_outbox` is a KEEP log in the data reset while `task_instances` is deleted and `register_records` is mixed; the outbox guard lets only the definer write, so a cascade from the reset would abort it. The ids stay plain references, as `notifications.task_id` already is |
| Share the field names with the typed entity work (gap 17) | applied (`register_key`, `record_id`, `task_id`) |

## Tests
API: the door promotes the context and drops a bad id and a key without an id; a task notification mail carries the task id; a record event mail carries the register key and the record id; the admin outbox filters by the context and rejects a bad task id (422). Web: an outbox row shows the record link and the task label.
