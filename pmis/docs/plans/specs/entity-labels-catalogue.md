# Spec: labels from the catalogue (FR-6 step 1, labels part)

From the FR-6 spec (follows, tags, locks, activity). Stacked on the FR-6b..d routes (#1141, on #919).

- Migration 1112 replaces the fixed kind list in `label_assign()` (active `labels` feature row of the kind) and `label_links()` (kind exists in `entity_kinds`). `labels.service.ts` validates the kind by shape only; the database decides.
- Test: a kind added to the catalogue gets assign and read with no code change; a hidden feature row refuses new labels and still allows reading; the old kinds work as before.
- Follows: the kind check follows in migration 4002 (see entity-catalogue-locks-follows.md). Locks and activity: own steps (see entity-activity-feed.md).
