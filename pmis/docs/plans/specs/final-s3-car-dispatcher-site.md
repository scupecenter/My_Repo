# FINAL-S3: Car Dispatcher site picker

Row FINAL-S3 (free text to Settings lists or pickers), the last open place.

- `car_dispatcher.site_id` was plain `text`. It now has the site picker through the table link mechanism of 1088/1089: new source `site` (the sites the caller may read; label is the site code and name), one `register_table_links` row. The field stays `text` and keeps the site id, so the booking flow (075 `fa_new_draft` writes `site_id` from the procurement record) and the booking trigger read the value unchanged. Migration 4087: the source check, `table_link_options` patched in place (idempotent), one link row. No table, grant, role or permission change.
- Why not a new field type: `register_fields.field_type` allows only the 056 types, and a single site (`multi_site`, format single) stores a list, which would change the stored value.
- Web: no change, the generic table link picker renders it.
- Already on main, not in this PR: deliverables `task_code` and `gate_code` (1089), car_dispatcher `vehicle_id` (1088), the list fields of #1662 (1503); HLC fiber team is #2350.

Registers adjusted: car_dispatcher (one picker link). Settings: none needed.
