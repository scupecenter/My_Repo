# Plan: checklists inside snags and register records (UX-6 step 1)

1. Migration 1066: `task_checklist_items` generalised in place (`entity_kind`, `entity_id` backfilled, `weight`; a trigger keeps task rows in step). No second table.
2. Routes: `GET` and `POST /checklists/:kind/:entity_id`, `PATCH` and `DELETE .../:item_id`; the task routes keep working. Roll-up derived: done over total, or by weights for the kinds ticked in Settings > Screens.
3. Web: one panel in the snag card and the register record drawer.
4. Not in this change: sub-items (step 2, after #878). No lock rule, new permission or change to existing rights.
