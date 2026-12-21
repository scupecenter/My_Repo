## 2026-12-08: Client error settings read needs a signed-in user
**Security**
- `client_error_settings_json()` (migration 9113) now refuses a call with no actor, like the other client error doors. No existing path changes: every caller (report, alerts, save settings) already runs inside a user session.
- Same name, owner and grants; no new table or key.
