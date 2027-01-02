## 2026-12-08 (L-2): nginx log does not write the user's calendar link
**Security.** The personal calendar link carries its secret in the path, and the default nginx access log used to write it. The installer now adds a special location for `/api/v1/me/calendar-feed/` with `access_log off` and the same request limits and proxy settings. No migration, contract, permission or new table.
