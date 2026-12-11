# C5-15 — Push notifications specific to the "My Day" page (migration 10562, contract 0.15.10562)

## Events, decided (rule 3)

A push goes out when something new waits for the caller on My Day: a task went late,
a task is due today, an approval waits for me, an unread mention. They travel through
the unified notification engine and the existing Web Push sender — no new channel, no
new device registration (the browsers of `push_subscriptions` are reused).

## What it builds

- `GET`/`PUT /me/push/my-day` (`MyDayPushPrefs`): one switch per box
  (`late`, `due_today`, `awaiting_my_approval`, `mentions`), all **off by default**,
  stored per person in `my_day_push_prefs` with a version for If-Match (stale → 412).
  Quiet hours are NOT duplicated: the sender obeys the personal do-not-disturb
  (`notif_user_quiet`, migration 0583).
- `my_day_push_due(limit)`: for the sender job, the browsers with unread in-app
  notifications of the kinds that feed a switched-on box, newer than the subscription
  cursor, and not in quiet hours. Kinds: late = `sla_negative_duration` /
  `idle_task_alert`; awaiting = `approval_due` / `assignment_request`; mentions =
  `mention`. **due_today has no kind on main yet** — the due-reminder carrier is a
  separate open item; the switch is stored and the wiring follows when that kind
  lands (recorded here as the plan, not as a hidden gap).
- The sender: `PushService.sendMyDayDue()` runs **first** in the 30-second tick, with
  the fixed payload opening `/my-work/my-day` (the M5-7 page), and shares the push
  cursor (`last_notification_at`) and `push_mark` with the main sender — a browser
  pushed for My Day is not pushed again for the inbox in the same pass. The payload
  carries no title or body, like the main push.
- Web: `MyDayPushPrefs` in Settings > Notifications (after the personal card), one
  switch per box + the quiet-hours note. Responsive through the same web interface.
- Tests: API (`my-day-push.test.ts` — 401, defaults off, save + stale version, the
  push once with the My Day payload and then nothing, a switched-off box never pushed,
  do-not-disturb silences and lifting it lets the next one through) and web
  (`myDayPushPrefs.test.tsx` — four switches off by default, saving the one turned on).

## Stacking

Branches from main. **Merge after M5-7** (the page the push opens). The prefs, sender
and settings are complete on their own before that.
