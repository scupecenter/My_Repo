## 2026-12-10: Batch door for warehouse need lines (migration 8079, contract 0.15.8079)
**Security**
- A new `wh_site_need_lines_batch(uuid[])` function of SECURITY DEFINER type (search path pinned, requires a signed-in user, capped at 1000 sites per call) wraps `wh_site_need_lines` so the region check per site stays inside it, granted to the application roles with its mirror `db/sql/8079_wh_site_need_lines_batch.sql`. Direct execution of `wh_site_need_lines(uuid)` stays blocked for the application roles (8932, P7-12).
**Changed**
- The `GET /warehouse/demand` request reads the lines with one query instead of a query per site, with the same answer. No new route, table or permission key.
