# FINAL-T5: digest, quiet hours, escalation

Status: draft for the owner's review. This PR changes only this doc. Scope relayed on 2026-12-01: digest, quiet hours and escalation on top of the notification work (#1061 and the N-063 channels #1454 and #1459). Code checked first: three of the pieces already exist in part on main; this spec lists only what is missing.

## What exists today (main)
- Quiet hours and snooze: migration 0583 (`notification_user_prefs`, `notif_user_quiet(user, at)`, `notif_kind_mandatory(kind)`); a mandatory kind is never held. Screen: Settings > Notifications (personal do-not-disturb, per-day schedule, time zone).
- Digests, in-app only: `daily_digest_notify` (0714, one in-app notice per person per day, counts of mentions, assignments, approvals and what waits on them), `weekly_digest_notify` (0166), `approval_digest_notify` (0362, waiting and stale approvals). Digest hour comes from the notification policy.
- Escalation: `sla_escalation_notify()` (0165): one in-app notice per person and task when an open task is past its SLA maximum and the rule names an `escalation_role`. Notify only; tasks that are late only.
- Channels: #1454 (spec) and #1459 (build, open) add `outbound_channels` (WhatsApp, SMS, Telegram, mock) on the outbound engine, with `held_since` for quiet time. #1061 is the job-safety notice path (`job_missed` notices through the same notification policy); it adds no digest or escalation logic.

## Gap
1. Digests reach only the bell. A person cannot choose to get the daily digest on a channel, nor choose daily, weekly or off per person.
2. Escalation exists only for late tasks. A notice that needs action (an approval waiting, a failed result, an issue) has no "not acknowledged after N hours, tell the next person" step.
3. Quiet hours hold in-app and email notices; the held state for channel deliveries exists in #1459 but nothing releases them as one digest at the end of quiet time.

## Proposal (reuse only)
1. Digest delivery: the existing digest functions keep writing the one notice per person. A person preference `digest.frequency` (`daily`, `weekly`, `off`, default today's behaviour) is added to `notification_user_prefs` (a column, additive). When #1459 lands, the digest notice goes to the person's enabled channels through the same notification policy gate, so the switches, matrix, rate cap and opt-out apply. No new send path.
2. Held notices as a digest: when quiet time ends, notices held for a person (in-app, email, channel) that are not mandatory are replaced by one summary notice per person (count by type, link to the bell), written by the hourly tick. Mandatory kinds are never held or merged. The originals stay readable in the bell.
3. Escalation rule: a setting `notifications.escalation` (guarded setting, reason and If-Match, audit), a list of `{ kind, after_hours, to_role | to_manager, max_steps }`, empty by default (so nothing changes). The hourly tick finds notices of those kinds that are still unread and unactioned after `after_hours` and writes one notice to the named role holders who may see the record (same eligibility as `sla_escalation_notify`), at most once per notice and step. Notify only: it changes no record, assignment, date or permission.
4. Settings: one card under Settings > Alerts for the escalation list (add, remove, hours, role), and the digest frequency in the personal notification page. EN and AR.
5. Tests: digest frequency honoured; quiet time end produces one summary and mandatory kinds pass; escalation fires once per step, only to people who can see the record, never to an inactive or break-glass user; with an empty list nothing happens; policy switch off sends nothing.

## Not covered
No change to who may see what, rights, RLS or grants. No auto action on the record. No new channel (that is N-063). No change to the mandatory kinds list without the owner.

## Order
Item 1 and 2 wait for #1459 (channel path). Item 3 and the personal frequency can be built first, on main.

## Open questions for the owner
1. Which notice kinds can escalate first (approval waiting, failed result, issue)?
2. Who is "next": a named role per rule, or the manager of the recipient (does a manager link exist in the data)?
3. Should the summary after quiet time also cover email, or only the bell and channels?

## Build status (2026-12-02)
- Item 1, personal digest choice: on main (migration 1007). Item 3, notify-only escalation: on main (migration 1008, tested in `notification-escalation.test.ts`).
- Item 2, summary at the end of quiet time, and the digest to a channel: this PR (#1512), migration 3815 on top of the N-063 channel path (3813, 3814). Both switches off by default (`notifications.quiet_summary`). The summary covers held channel deliveries (2 or more) and, for a person with no channel, the unread bell notices that arrived in their quiet time (2 or more); mandatory kinds are never counted; originals stay in the bell; the hourly tick `notif_quiet_tick` runs under the policy lock. Open question 3: mail written in quiet time stays unsent (0583), the summary is the bell notice.
- #1478 (this spec) and the quiet-summary/channel-digest build are carried by #2819 migration 9652 on the one channel store (4038/4039/9651), with personal digest hour/weekday and per-step escalation channels/method + quiet-hours respect, all off by default. See `docs/specs/n063-notification-delivery.md`.
