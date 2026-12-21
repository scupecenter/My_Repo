## Personal labels on snags, issues and warehouse items (CP-02)

### Added
- Personal labels now work on QC snags, Issue Log records and warehouse items, in addition to sites, register records, tasks and document slots (migration 4129, mirror `db/sql/4129_labels_snag_issue_warehouse.sql`, contract 0.15.4129).
- Same table, same component: the kind CHECK on `user_label_links.kind` widened, and the kind lists inside `label_assign` and `label_links` were patched in place. No new table, routine or grant.
- The context rule is unchanged: a context (register key) belongs to `register_record` only, so the new kinds take none (422).
- The LabelPicker sits on the snag card, on each realised-issue row of the risk drawer, and as a Labels column of the warehouse items table; My Labels groups the three new kinds like the others.
- Personal data only: a label and its links belong to the person who made them; nobody else sees or uses them; no grant, role, permission or visibility change. Assigning is audited.
