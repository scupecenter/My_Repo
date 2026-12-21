# Daily digest of what changed for me (data-entry item 12)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Label: 0.15.732. Migration 0714 (mirror `db/sql/713_daily_digest_notify.sql`). Additive.

## What

One in-app notification per person per day that tells them what changed for them in the last 24 hours, written by the existing daily job once the notification-policy digest hour has come in the policy time zone. Nothing changes for anyone who had no activity. No new screen, no new endpoint, no contract change.

## Why

The suggestion list (item 12): "daily digest of what changed for me (respect quiet hours)". The workspace already mails immediate notifications and writes a weekly task-colour summary on Sundays; nothing tells a person, once a day, what actually landed for them since yesterday.

## Mechanisms reused (nothing isolated)

- The daily job gate `notif_digest_due()` and the `weekly_digest_notify()` pattern (migration 0166): a database function that writes idempotent in-app notifications, called from `jobs.service` inside the existing daily due block.
- The notifications table itself is the source of "what changed for me": every assignment, mention, reply, approval request and state change already lands there. The digest counts the last 24 hours of a person's own notifications by kind group and links to `/notifications`.
- Approvals still waiting on the person right now are counted from the approval tables so the digest names real pending work.
- Quiet hours: the personal do-not-disturb windows (`notif_my_prefs_set`, the `quiet_mail` decision) already hold mail during quiet hours. The digest is an in-app bell entry, which never interrupts; when an admin adds the kind `daily_digest` to `mail.notification_kinds`, the existing mail decision layer applies quiet hours to the mailed copy unchanged.
- Mail kind catalogue: `mail_kind_catalogue()` is patched in place with the same `regexp_replace` pattern as migration 0363 so `daily_digest` can be switched on for mail from Settings > Alerts > Mail. It is NOT mailed by default (unchanged rule).

## The function

`daily_digest_notify(p_day date DEFAULT NULL) RETURNS integer`, SECURITY DEFINER, `SET search_path = pg_catalog, public`, idempotent per person per day (title carries the date, same dedupe pattern as the weekly digest).

Recipients: active users (not deleted, not break-glass). Content per person, all counts over the 24 hours ending at the run:

- new in-app notifications, split into mentions/replies, assignments, approval requests, and everything else;
- approvals waiting on the person right now.

A person with zero new notifications and zero waiting approvals gets nothing.

Returns the number written; never void; a later run of the same day writes nothing twice.

## Tests

API: unit-level coverage of the job hook (calls the function once the digest hour is due, idempotent on a second call) plus a database-level test of the function: writes one row per eligible person with activity, skips the person with none, skips deleted and break-glass users, dedupes on repeat, counts waiting approvals. EN/AR text through the existing notification rendering.

## Docs

This plan-doc section, one README_AR row and one HANDOVER row ship with the feature PR.
