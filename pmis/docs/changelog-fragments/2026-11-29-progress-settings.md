## R2-3 follow-up: grouping and milestone weights of the progress cards are editable (migration 0952, contract 0.15.952)

### إضافة
- Setting `dashboard.progress_groups` (default grouping region or contractor, and a weight per milestone; empty weights mean equal weights). `GET` and `PUT /settings/dashboard/progress-groups`: read needs `dashboard.view`, write is `admin.settings` edit for all regions, reason, If-Match, audited as `progress_groups_update` with before and after. Migration 0952 adds only a guarded reader and writer (pattern of 0612); no new table.
- `GET /dashboard/progress-groups` and `GET /dashboard/baseline-variance` open with the saved grouping when the request names none; progress-groups uses the saved weights and reports `weighted`.
- Settings > Dashboard card "Progress cards: grouping and weights".
