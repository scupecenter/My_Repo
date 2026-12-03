# Report Center door tables: row security forced

Migration 4836. The send log, its recipients and the schedules (1631, 1632) have row security on and a policy for the definer role. This adds FORCE so the table owner obeys the same policies. Writes still go through the audited doors (`report_delivery_send`, `report_schedule_save`, `report_schedule_remove`). No new table, key, role or grant.
