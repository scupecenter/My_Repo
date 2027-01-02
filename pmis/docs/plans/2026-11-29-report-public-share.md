# Report Center: an expiring read-only public link (R2-12, migration 1872, contract 0.15.614)

Scope: an expiring read-only public share link for reports, a short default expiry, an on/off switch in Settings, default OFF. Nothing wider.

## What it is
- Settings > Data > Reports gets the switch "Public report links" (setting `reports.public_share`, `enabled` false by default, `days` 3 by default, 1 to 14). Only a System Admin or an all-regions Settings delegate changes it, with a reason and If-Match; audited (`reports_public_share_update`).
- On a report, a person who can use the e-mail format of their role sees "Share link" (only while the switch is ON). It runs the report as that person (their grants, regions, row rules), saves the figures, and returns a random secret path once. Only its sha-256 hash is stored.
- The link opens a read-only HTML page of those saved figures: no sign-in, no live data, no other route into the system, no edit.
- It stops at its expiry, when its maker or an admin revokes it, or when the switch goes OFF. A wrong, revoked or expired secret and a switch that is OFF all answer the same 404.
- The public page is never cached, sends no referrer, asks search engines to skip it, allows no script and no outside load, and is rate limited per address (30 a minute).
- Making a link is a file-out action: the admin export lock applies. At most 20 live links per person. The link list (own links; admin all) shows state, expiry and how many times it was opened, never the secret.

## What it does not touch
No permission, grant, RLS or export-lock rule is changed. The page reads one door table (`report_shares`) through `report_share_open`, which returns the saved snapshot only. Data reset keeps the table.

## Tests
API `test/report-public-share.test.ts` (OFF by default, admin only, days range, link opens without a session, hash only, revoke by maker only, expiry, switch OFF closes all links, audit). Web: Settings switch, Report Center button, secret shown once, revoke.

## Not built here (one line)
Links to a live report or to a saved design are not offered; the link is always a saved copy.
