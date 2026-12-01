# feat(labels): personal labels on tasks and document slots (ENG-9a, 1446, 0.15.1446)

Status: BUILT locally, draft PR. Product: Telecom Site Delivery Workspace.

What it adds
- The personal labels of 0740 take two more kinds: `task` (task id) and `document` (document slot id). Label picker in the task drawer and on each document slot; My labels lists them.
- Migration 1446 extends the CHECK on user_label_links.kind and the kind lists inside label_assign and label_links. No new table, routine or grant.

Choices
- Personal data only: a label and its links are read by their owner alone, so no access changes.
- Stays on like the existing site and register labels (a picker, not a rule). Hiding a label stays the way to stop using one.
- A document link shows the slot id in My labels, since a slot has no page of its own.
