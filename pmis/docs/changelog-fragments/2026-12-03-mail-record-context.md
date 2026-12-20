## 2026-12-03 - The outbound mail log carries the typed record context from its source (gap 27)
### Decisions
- No new table and no new permission. The mail log remains a retained record and nothing is deleted from it.
- No foreign key on task_id or record_id: the mail log is kept when data is reset while tasks are deleted, and any cascading delete would stop the reset.
### Added
- Migration 4285: three columns in `mail_outbox` (register_key, record_id and task_id) with a rule: the key is stored only together with the record id.
- The queue writer captures the context from the calling source and drops an invalid value without rejecting the mail.
- Task notification mail carries the task id, and register-event mail carries the register key and its id.
- Admin filtering of the outbox by context, and the mail delivery screen shows the record link and the task tag.
### Changed
- No change to mail sending, its policy, or its current lists.
### Security
- A foreign key on to_user_id and created_by to users with SET NULL, in the deferred-validation pattern.
### Open
- Nothing.
