# SMS and calendar connectors (N-094, migration 3830)

The connector rows and the switches. The switches are the settings connector_sms.enabled and connector_calendar.enabled, both false in the seed. Nothing sends or syncs yet, so turning a switch on changes no behaviour until the send/sync follow-up is approved and built.

- Keys and modules: `sms_connectors` and `calendar_connectors`. Two approval levels each, several records per site. Templates: `TPL-SMS-CONNECTORS`, `TPL-CAL-CONNECTORS`.
- Secrets: a row names the environment variable of its token in `auth_env`; the token itself is never stored in the database. Ops sets the variable on the API host when the send/sync follow-up lands.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links.
- Permissions: the Matrix rows are empty in the seed; no grant is seeded.
- Data reset: two parts (`sms_connectors`, `calendar_connectors`) in `data_reset_parts()`.
