# N1: the security alert link without editing applied migrations

Source: full-system review, item N1.

## Problem
Main commit 2db425cd (LNK-4, #2941) changed the security alert link from `/admin/security-alerts` to `/admin/logs/alerts` by editing the applied migrations 0045_logs_core and 0055_p9_logs_mail (and their db/sql mirrors 044 and 054). An applied migration must not change: its checksum changes, and a database that already applied it never gets the new text.

## Decision
- Restore the four files to their original text (the diff is only the link strings).
- Migration 5151 (free range 5060-5159; 5147 and 5150 are used by open PRs): `CREATE OR REPLACE FUNCTION sec_alert_raise_at`, the 0055 body with only the two link strings changed. `sec_alert_raise` holds no link, it only wraps `sec_alert_raise_at`, so it is not touched. 0045's older `sec_alert_raise` is already replaced by 0055.
- Owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO pmis_definer`: stated again exactly as 0055, so no grant changes.

## Result
A fresh database replays the originals and then 5151; an existing database gets 5151. Both end with the same function. Alerts already raised keep the link they had.

## Plan and tests
1. Four reverts. 2. Migration plus byte-identical Prisma copy. 3. Contract history entry. 4. `test/sec-alert-link-route.test.ts`: the in-app link and the mail text use `/admin/logs/alerts?id=` and never `/admin/security-alerts`; the function stays a security definer owned by pmis_definer and not executable by PUBLIC or pmis_app. `mail.test.ts` already checks the mail link.
