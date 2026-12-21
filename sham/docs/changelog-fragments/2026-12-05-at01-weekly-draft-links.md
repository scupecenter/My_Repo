## 2026-12-05: The weekly status draft shows its fields as links (AT-01)
**Added**
- Above the draft text on the site page: the current and next stage and progress open the site page, each open issue opens its record in the Issues register, and the stopped task opens the task. The draft stays read-and-copy only; nothing is saved or sent.
- The API: the two fields `open_issues[].register_entity_id` and `stopped_at.task_id` (added, contract 0.15.6204, no migration).
**Security**
- No change to permissions, roles or grants.
