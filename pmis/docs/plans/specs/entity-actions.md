# Follow, labels and activity by kind (FR-6b..d, contract 0.15.927)

No migration, no new table, no rule of its own. Same pattern as FR-6a (comments).

- `PUT/DELETE /entities/{kind}/{id}/follow`: site and register record, through `FollowService` (view right, regions and idempotence unchanged). 404 when `entity_features` has no active `follows` row for the kind. Stopping stays allowed when the feature is hidden: it removes only the caller's own watch.
- `GET /entities/{kind}/{id}/labels`: the caller's own labels, through `LabelsService.links`. 404 without an active `labels` row.
- `GET /entities/{kind}/{id}/activity`: task and register record, through the history readers that own them. There is no activity feature row, so any active feature row of the kind enables it.

The record id is the stable entity id (for register records the latest version row is found from it). Locks stay out until the DB security tests.

Rollout: follows 2 kinds (site, register record), labels 2 kinds, activity 2 kinds (task, register record), all covered. Kinds with no such feature today are not listed. Follow-up: web screens still call the old routes; moving them onto the one hook is a later batch.
