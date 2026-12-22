## 2026-12-08: The settings-coverage screen requires a System Admin
**Security**
- Two routes in `settings/coverage` (reading coverage and registering back doors) accepted any signed-in user. Now reading requires `admin.settings` view, and registering requires `admin.settings` edit (System Admin or delegate). A non-admin is rejected before the request rate limiter and before any database door.
- No new permissions, keys or roles; tightening only.
