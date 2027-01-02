## Folding repeated notifications in the bell (GAP2-04)

### Added
- The notification bell can now fold repeated notifications of the same type about the same record (the same entity, or the same link when there is no entity) arriving within a time window into one row with a count (xN), headed by the newest. Nothing is deleted, merged or changed on the server: every notification stays in the inbox with its own status, and nothing is affected of personal preferences, do-not-disturb, digest, snooze, escalation or the server-side 10-minute deduplication.
- Opening the folded row opens its newest notification, and marks every notification in the row read when the setting is enabled, through the existing read call and with no new endpoint.
- A new `notify_bundle` section in the interface settings (Settings > Screens > Interface): enable (off by default, so nothing changes until the admin enables it), minimum count from 2 to 20 (default 3), window in hours from 1 to 168 (default 24), and reading every notification in the row on opening it (default enabled). The server validates the values (refusal with the codes `unknown_key`, `invalid` and `out_of_range` at `/sections/notify_bundle/...`).
- Migration 8904 patches `ui_features_seed()` and `ui_features_validate(jsonb)` in place and idempotently; with no new table, grant or permission key (contract 0.15.8904).
