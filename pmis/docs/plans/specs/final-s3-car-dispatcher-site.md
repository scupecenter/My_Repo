# FINAL-S3: Car Dispatcher site picker

Row FINAL-S3 (free text to Settings lists or pickers), the last open place.

- `car_dispatcher.site_id` was plain `text`; it is now field type `site`: the single-site picker (search over the sites the caller may see, stored value stays the site id). Migration 4087, one idempotent field update; no table, no list, no permission change.
- The booking flow (075 `fa_new_draft` writes `site_id` from the procurement record) and the booking trigger read the value unchanged.
- Web: new `SiteInput` (single-site picker, modelled on `MultiSiteInput`); `showTyped` shows the site code from the record refs, falling back to the stored id.
- Already on main, not in this PR: deliverables `task_code` (task_definition table link, 1089), car_dispatcher `vehicle_id` (register link to the vehicle records, 1088), the four list fields of #1205.

Registers adjusted: car_dispatcher (one field type). Settings: none needed.
