# My Day page (M5-7, v2)

Rebuild of #2304 with #954 and #944. The page at `/my-work/my-day` (menu: My Work > My day) shows
the worker's day in boxes: the six boxes of the strip with their items, plus four PMO boxes.

## The six boxes (R5-31: each loads and fails on its own)

| Box | Source | Items | Link |
| --- | --- | --- | --- |
| Late | `GET /me/tasks?bucket=late` | late tasks | /my-work |
| Due today | `GET /me/tasks?bucket=do_now`, kept to `planned_date` = today | tasks due today | /my-work |
| Awaiting my approval | `GET /approvals?tab=all` | approvals awaiting me | /approvals |
| Followed sites changed | `GET /me/day` | count only, with the window (`change_days`) | /inbox |
| Today's plan | `GET /daily-plans?date=<today>` | today's plan rows | /my-work/daily-plan |
| Inbox | `GET /notifications` | unread notifications (`unread_count`) | /inbox |

One source failing shows that box's error state with a retry; the other boxes keep working. No new
endpoint: the page reuses the six sources with their own rights and region scope.

## PMO boxes (P5-6)

- Gate decisions awaiting me — approvals whose task is a milestone task (`task.is_milestone_task`).
- PMO approvals — approvals at the approve level (`level_kind = approve`).
- Due benefit reviews — no source on the server yet: the box says so and stays hidden until the
  portfolio/benefit source lands; its toggle defaults off.
- Risk escalations — no source on the server yet: the box says so (linking to the risks register) and
  stays hidden until a risk-escalation feed lands; its toggle defaults off.

## Settings (R5-30)

- `my_day.enabled` and `my_day.change_days` (1–30, default 3) control the strip and the page together.
- `my_day.boxes`: one show/hide toggle per box (Settings > Screens > Interface). All on by default
  except the two PMO boxes with no source yet.
- A disabled page shows a clear message, not an empty page.

## Migration

10040_my_day_menu_blocks (mirror `db/sql/10040_my_day_menu_blocks.sql`): menu entry `my_day` (group
`work`, ordered after the highest work entry) and the `boxes` toggles in `ui.features` (seed +
validate patched in place, idempotently). The spec number 0961 was renumbered to 10040 from this
builder's migration block (10040–10049).

## Tests

`pmis/apps/web/src/pages/MyDay.test.tsx`: all ten boxes render with their sources' counts; one
failing source drops only its own box; a failing approvals source drops its three boxes and nothing
else; a hidden box does not render; a disabled page shows the message.
