# Task due reminder: a direct 'your task is due / overdue' notice to the assignee

Status (checked against main `53d1efea25`, 2026-12-11): built, migration 9620, PR open (not merged).
No new N-number: the N-numbers in the original scoping are taken (N-064 email-in, N-065 SSO, N-066
dashboard, N-068 collapsible groups, N-069 skip-to-content). This spec uses a descriptive slug.

## The gap (verified, not assumed)

The reminder system has task reminders, but none of them tells the assignee of a TASK that the task
itself is due:

| Mechanism | Who is reminded | Evidence |
|---|---|---|
| `idle_task_alert` (0530) | Team Leads, not the assignee | `pmis/docs/ops/notification-policy.md` |
| `sla_escalation` (0165) | the escalation role of the SLA rule | `pmis/db/sql/164_sla_escalation_notify.sql` |
| Expiry radar (0360) | Matrix holders / responsible | `pmis/docs/ops/expiry-radar.md` |
| `due_date` (open PR #1605, migration 1570) | holder / owner / raiser of a snag, issue, risk, meeting action, document slot | `pmis/db/sql/1570_due_date_alerts.sql` on branch `feat/due-dates-r3` |
| `task_due` / `task_overdue` on main | nothing: code search for `task_due` returns 0 hits; `task_overdue` appears only as an outbound event-kind name (1575, 8108) with no in-app emitter | GitHub code search, 2026-12-11 |

So a task whose due date arrives is never the subject of a direct 'your task is due' notice to the
person holding it. This spec builds exactly that, and nothing else.

## Scope

- One database function `task_due_notify(p_now)` (migration 9620) + byte-identical mirror.
- Two catalogue kinds, `task_due` (ord 73) and `task_overdue` (ord 74), in `notif_catalogue()` (0145).
- One scheduler tick `task_due` (hourly) in `job_registry` (1097), `JOB_REGISTRY_CODES`, and
  `jobs.service.ts` (`taskDueReminders()`, called from the hourly policy step after `slaEscalations()`).
- One setting `tasks.due_reminder`, OFF by default.
- The two kinds join `outbound_event_kinds()` (1575), so an outbound destination can listen to them.
- Tests: `pmis/apps/api/test/task-due-reminder.test.ts` (integration, real test database).

## Design

- **Source record:** `task_instances` in the open states (`open`, `entry`, `in_review`, `in_approval`)
  with `due_date` not null. The recipient is the person holding the task, `ball_in_court_user_id`
  (only active, not break-glass, in scope of the task's region). A task with no holder tells nobody
  here; the idle-task alert and the no-holder path already cover unheld work.
- **Trigger:** the hourly tick calls `task_due_notify()`. It does nothing before 07:00 local time, so
  the notices land in the morning (the same gate as `due_date_alerts`, 1570). Lead days come from the
  setting (`lead_days`, default `[3, 1, 0]`): a task due in 3 days, tomorrow, or today gets a
  `task_due` notice, one per (person, task, due date, lead day). A task past its due date gets one
  `task_overdue` notice per (person, task, due date), unless the setting's `overdue` is false.
  Safe to repeat: a second run the same day writes nothing twice.
- **Relation and link:** the notice carries `task_id` (the foreign key to the task), `region_id` and
  `module_key` (`sites`), and the deep link `/tasks/{id}` with a `#task-due-` / `#task-overdue-`
  anchor that makes each lead day distinct. The anchor is part of the dedupe key.
- **Governance:** the two kinds are in the catalogue, so the policy gate (0530) governs every row:
  the policy switch, the type x channel matrix, the rate cap. The personal layer (0583) holds the
  notice in quiet hours. The matrix columns can add further recipients, as for every governed kind.
  The notices are written with a plain INSERT, like `due_date_alerts` (1570): the one writer
  `notify()` dedupes per (person, kind, task), which would swallow the 3-day notice once the 1-day
  notice exists; the table triggers still apply the policy, the personal layer and the column
  fanout to every row written.
- **Delivery:** through the per-type channel matrix, like every governed kind. In-app is on by
  default for the two types; e-mail follows the stored matrix row for the type (off by default),
  then `mail.notification_kinds`. SMS / WhatsApp / Telegram go through the channel registry
  (PR #3881, on top of the `outbound_channels` table of PR #2819, migration 4038) once the admin
  turns the channel on; the notification module routes the type through the channels the admin
  chose for it. No SMTP, VAPID or JOBS activation is part of this change.
- **Settings, complete and OFF by default:** the setting row is seeded by the migration
  (`{"enabled": false, "lead_days": [3, 1, 0], "overdue": true}`); absent or invalid values fall
  back to off / `[3, 1, 0]` / `true`. The tick is switchable per tick by a System Admin in
  Logs > Job runs; the per-type channels are editable in Settings > Alerts > Policy. Nothing is
  sent until the admin turns the setting on.
- **Today is read from `p_now`, not from the wall clock:** unlike `due_date_alerts` (1570), which
  reads `cal_today()`, this function derives the day from its `p_now` argument, so the tests can
  pin the day. The job passes no argument, so in production the day is the local day.

## Links / relations / triggers / input / output

| Type | Links / relations | Trigger | Input | Output |
|---|---|---|---|---|
| `task_due` | `task_instances` (task, due date, ball holder), `notifications.task_id` (FK to the task), deep link `/tasks/{id}` | hourly tick `task_due`, 07:00 gate, `(due_date - today)` in `lead_days` | task record + due date + holder | one in-app notice to the holder, via the channels of its type |
| `task_overdue` | same as `task_due` | hourly tick `task_due`, 07:00 gate, `due_date < today`, setting `overdue` on | task record + due date + holder | one in-app notice to the holder, via the channels of its type |

## Applies / does not apply

- Applies to: every open task with a due date and a holder, in every region.
- Does not apply to: closed tasks (`approved` and the other closed states); tasks with no due date;
  tasks with no holder; snags, issues, risks, meeting actions, document slots (those are #1605);
  register-row dates (those are the expiry radar). It changes no task, no assignment, no permission
  and no date. Notify only.

## Merge order

PR #2819 (notification channels, migrations 4038/4039) first, then PR #3881 (channel registry), then
this PR. This PR does not touch any file of #2819 or #3881 except the shared `job_registry` seed
pattern (a new row, no edit of their rows) and does not touch `notif_policy_tick`, so it does not
conflict with #1605's patch of that function. It does patch `notif_catalogue()` (ord 73/74; merged #1605
uses ord 70/71/72 for `due_date`/`due_date_overdue`/`due_date_escalation`) and `outbound_event_kinds()` (adds the two kinds, idempotent).

## Tests

`pmis/apps/api/test/task-due-reminder.test.ts` (integration, real test database): off by default
(absent setting and `enabled: false` write nothing); due in 3 days writes one `task_due` notice to
the holder with the task link, and a second run adds nothing; each lead day writes its own notice;
past due writes one `task_overdue` notice, once; `overdue: false` writes nothing past due; no holder
and a closed task write nothing; the policy governs it (switch off writes nothing; in-app off in
the matrix writes nothing; back on writes the notice). The registry test asserts `task_due` is in
`JOB_REGISTRY_CODES`. No local run was possible here (no clone, no test database in this
environment); CI runs the suite.
