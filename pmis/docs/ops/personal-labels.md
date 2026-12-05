# Personal labels: operations

Contract 0.15.620 (migration 0740), extended by 0.15.1513 (migration 1513, WH-26).

## What runs
- Tables `user_labels` and `user_label_links`, routines `label_list`, `label_save`, `label_archive`, `label_assign`, `label_links`. Everything is SECURITY DEFINER and scoped to the caller (`app_actor()`): a person only ever reads and writes their own labels and links. Labels are hidden (`is_active = false`), never deleted.
- Kinds after 1513: `site`, `register_record`, `snag`, `company`, `warehouse_item` (and `task`, `document` once 1446 lands; 1513 is merge-safe with it, the final list is the union). `context` is the register key and stays register-record-only.
- Limits: at most 30 active labels per person, names 1-40 characters, unique per person among the active ones (409 `duplicate`), colour from the fixed palette (422 `validation_failed`).

## Where it shows
- Site page and register record drawer (0740), the Warehouse items list (1513, first StandardTable with `labelsKind`), My labels (`/my-labels`) with links back to every labelled record.
- Any StandardTable screen can opt in by passing `labelsKind` (chips + picker column, "filter by my label" select).

## Failure modes
- A link to a record that is gone or unreadable shows nothing but the caller's own label id; the link lists never join the record tables.
- Audit: `label_kinds_more_applied` (1513). Assign/unassign/archive are not audited (personal display data, like saved views); the data reset keeps labels (0152).

## No routine maintenance
Nothing to purge, reindex or rotate. The constraint widening of 1513 is idempotent and safe to re-apply.

With the label catalogue (1980, FR-6) the assignable kinds come from Settings > Registers > Entity features: the labels row of a kind, active or hidden, governs new labels. Snag, company and warehouse-item labels are the rows `snag_labels`, `company_labels` and `warehouse_item_labels` there.
