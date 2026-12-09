# Settings-guard trigger triplet of the M-series doors (G-18, migration 4089)

## Why

The M-series Connect settings (`messaging.features` of 8056, `channels.features` of 8057, `meetings.features` of 8059) are
guarded settings: the row changes only through its audited door, and the `settings_guarded_keys` trigger triplet (INSERT,
UPDATE, DELETE) refuses any other writer but the definer path and the migration role. 8056 and 8057 carry the triplet; 8059
shipped the door (`admin_set_meetings_features`: System Admin or all-regions delegate of `admin.settings`, a reason, an
If-Match version on `settings_etag`, the `meetings_features_update` audit row) but not the triplet. 4089 restores it, identical
in shape to 8056/8057, so all three M-series doors are guarded the same way.

## What changes

Three triggers on `settings` for the key `meetings.features` (`b_settings_meetings_features`,
`b_settings_meetings_features_update`, `b_settings_meetings_features_delete`), each executing `settings_guarded_keys()`.
The seed row of 8059 predates the guard, which is the order the guard expects. No function, grant, key or value changes;
the door is untouched.

## Verification

`apps/api/test/settings-guard-m-series.test.ts`: the exact triplet exists for all three M-series keys; a direct UPDATE or
DELETE as the application role is refused; the door refuses a non-admin, a short reason and a stale version, writes with the
right version, and the change is audited (`meetings_features_update`).
