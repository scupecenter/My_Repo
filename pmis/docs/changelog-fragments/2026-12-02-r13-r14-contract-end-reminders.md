## 2026-12-02 (added): Contract batches and expiry reminders (R13 and R14)
**Added**
- A contract batch table (every 6 or 12 months) and reminders before delegations, roles and group membership expire, with an end date for group membership through `PATCH /groups/{id}/members/{userId}`. All off by default, edited from Settings > Alerts > Expiry radar (on/off, alert periods and expiry-type options), and saving the screen never deletes them.
**Security**
- Two new guarded functions: setting a group membership end, and saving the reminder sources in settings, with two execute permissions documented in migration 4731 (its db/sql mirror is byte-identical): `GRANT EXECUTE ON FUNCTION idm_group_set_member_end(uuid, uuid, date, text) TO pmis_app` and `GRANT EXECUTE ON FUNCTION admin_set_expiry_radar_reminders(jsonb, jsonb, text) TO pmis_app`.
**Open**
- None.
