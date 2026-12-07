# Expiry radar (0360, screen 0760)

The daily job `expiry_radar_notify()` writes an in-app notice to the Matrix holders of a register row when a date that ends something is close (permit valid to, lease expiry, billing conversion, equipment due date). One notice for the tightest lead time reached.

## Settings screen (contract 0.15.640)
Settings > Alerts > Expiry radar (System Admin or a delegate of `admin.settings` for all regions). It edits the setting `expiry.radar`:
- the switch (off: no notice is written);
- for each watched register: the date field (any active date field of an active, enabled register) and 1 to 6 lead times, 0 to 365 days (0 warns on the day itself);
- saved with a reason, If-Match and an audit row `expiry_radar_update` (before and after). `GET` and `PUT /settings/expiry-radar`.

## What stays where
- Who is warned: the Matrix row of the register and region (unchanged).
- Mail: the kind `expiry_radar` is mailed only when added in Alerts > Mail (unchanged).
- Records are never changed by the radar.

## Per-source options and recipients (1450)
Each entry of `expiry.radar` also has `enabled` (default true for existing entries; new sources are added off), `recipients` (`matrix`, `responsible` = the record creator, `both`; default `matrix`) and `repeat_days` (0 = off). Recipients pass `reminder_recipients_checked`: a person is noticed only if they already have access to the record (active, in scope of its region and module); otherwise the Matrix holders; otherwise the System Admins. No right is created. New sources, all off: contractors `contract_end`, car_dispatcher `insurance_expiry`, `permit_expiry`, `inspection_date`, acquisition `lease_termination_notice_date`.
Also `overdue_days` (0 = off): one notice 'Expired: ...' per record and date, up to N days after the date. A register can have several date fields: the entry key is `<register>` or `<register>#<field>`, each field once. Every notice is an INSERT into notifications, so the policy gate, channel matrix, quiet time and dedupe of 0530/0583 apply as for any notice (1097 header).
