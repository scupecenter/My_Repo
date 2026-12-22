## Forced row security on six tables (P-25)

### Security
- Enabling FORCE ROW LEVEL SECURITY on `access_requests`, `dashboard_share_links`, `entity_aliases`, `intake_staged`, `register_header_aliases` and `site_weather` — row security was enabled without force, and now applies to the table owner too like the rest of the schema. No change to any access path: the door functions carry BYPASSRLS and the tables' owner is the installer. Migration 9565 with an identical mirror in db/sql.
