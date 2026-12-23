# Automation flows: entry holders, cross-register rules, starters (99982)

- The three proven differences of #4127 land inside the existing `automation_flows` engine; no second engine, #4127 untouched.
- Audience `entry_holders` beside the six, resolved through `reg_entry_holders(register, region)`.
- Cross-register rules (`register_key` optional except `date_reached`, no conditions tree then), new `version_created` trigger, and `armed_at` anti-flood on state/version triggers.
- Four seeded OFF starter rules: late approval, idle draft, returned record, missing weekly status.
- Preview simulates a switched-off rule as if armed now and writes nothing.
- `GET /register-records/{record_id}/automations` and the record Automations tab (fired + watching) for any reader of the record.
