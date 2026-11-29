# Table batch 5 (TA-1), no migration

Moves three more plain tables onto StandardTable, keeping existing test ids (wrapper divs keep `rb-table` and `es-table`).

Done: Mail delivery outbox, Recycle bin, Scheduled export. Total 21 of about 94.

Not moved: the audit log before/after diff (a small key-value diff, not a list).

Left: the other settings tables, Dashboard tables, Users, Profiles, Daily plan, Warehouse logistics.
