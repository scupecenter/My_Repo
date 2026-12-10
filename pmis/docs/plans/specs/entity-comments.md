# One comment reader (FR-6, F5)

Problem: comments are read by two endpoints (task and register record) with the same shape, and a new kind that gets comments would need a third.

Design (no migration, no permission change):
- `GET /entities/{kind}/{id}/comments` reads the thread of any kind with an active `comments` row in `entity_features` (FR-5): `task` and `register_record` today.
- It adds no rule. It finds the record and hands the read to the reader that already owns the kind (`WorkflowService.comments`, `RegistersService.comments`), so visibility, region and module checks, paging and the Comment shape are unchanged. A stranger gets the same 404.
- Hiding the feature in Settings > Registers > Entity features hides this read; the old endpoints are untouched.

Rollout: comments exist for 2 kinds (task, register record); both covered (2 of 2). Site and other kinds have no comments today, so they are deliberately not listed. Follows, labels and activity readers follow as FR-6b..d (3 remaining); locks last, after the DB security tests.

Registers adjusted: none. Reuses: entity_features (FR-5), existing comment readers.
