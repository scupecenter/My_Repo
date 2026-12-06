# G-13: warranty starts on the PAC date

Contract 0.15.3610, migration 3610. Follow-up named on GR-4 (1136): "auto-create the site counter when PAC is approved". Nothing was run against a database. Type-check not verified locally; CI is the gate.

## What it does
- Setting `warranty.pac_auto` {enabled (false), lead_days (30), tasks per warranty kind {pac, fac}}. Default map: SiteDlp = B13 (CW PAC) and B15 (CW FAC); Equipment = D16 (TE PAC) and D18 (TE FAC). Written only by `admin_save_warranty_pac_auto` (admin.settings edit, reason, If-Match, audited). Off: nothing is derived, shown or counted.
- `warranty_pac_counters(site)`: per site and kind whose PAC task is approved: PAC date (actual date, else approved date), months, start = PAC date, end = start + months, status (active, expiring, expired, closed by FAC, months missing), source.
- Months: the Warranty / DLP record of the site and kind (no serial) when there is one, else the default months table (1366) by contractor and scope.
- Manual override kept: if an approved Warranty / DLP record of the site and kind exists, its start, months and end win. `differs` says when its start is not the PAC date.
- Derived only: nothing is written to a register and no approval is bypassed, so the counter cannot drift from the task or the record.
- Shown on the site (card under the summary strip, only while on and only when there is a counter) and in alerts (dashboard strip `warranty_pac`: derived counters that expired or end within lead_days; records are already counted by the expiry radar, so there is no double count).
- Settings: Registers > Contractors, card next to the default months table. EN + AR.

## Not in this PR
- No record is created in the register (the record needs its two approval levels and an entry holder, so creating it silently would bypass the Matrix). The derived counter is the automatic part; the record stays the manual override.
- The daily expiry notice (expiry_radar_notify) is not extended: it reads register fields. The strip carries the derived counters.

## New objects
No table, no permission key, no role. EXECUTE for pmis_app on the reader, the strip function and the writer (admin_save_* convention).
