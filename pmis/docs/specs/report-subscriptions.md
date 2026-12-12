# Self-subscribe and unsubscribe from the mail (C1-12, migration 10303)

Items: "Self-subscribe to a report" + "Unsubscribe link in the scheduled-report
email footer". Depends on R1-3 as specified; R1-3 does not exist on main yet, so
this PR codes against the spec-named interfaces and stands alone.

## Data

Migration 10303 adds two tables (RLS forced, app roles as usual):

- `report_subscriptions`: one row per user + schedule + channel (`mail` or
  `in_app`), with `paused`. A subscription never changes its schedule or
  channel (a trigger refuses it); only pause/resume is an update.
- `report_unsubscribe_tokens`: one row per issued link, holding only the sha256
  hash of the token, its expiry, whether it was used, and the attempt count.

Settings (seeded): `reports.self_subscribe_enabled` (true),
`reports.unsubscribe_link_enabled` (true, on by default),
`reports.unsubscribe_footer_text_en` / `_ar`, `reports.unsubscribe_token_days`
(30).

## Behaviour

- Subscribe (`POST /reports/subscriptions`, dashboard view): the caller
  subscribes themself to a schedule they can read (their own schedules, or a
  System Admin for any schedule). Subscribing again to the same schedule
  resumes a paused subscription instead of duplicating it. Audited
  `report_subscription_subscribe`.
- My subscriptions (`GET /reports/subscriptions/mine`, `/reports/subscriptions`
  page): the caller's subscriptions with the schedule name where it still
  exists, pause/resume and unsubscribe. A subscription whose schedule is gone
  keeps its row with no name; no mail is ever sent for it. Search finds this
  page under "my subscriptions".
- Mail footer (`GET /reports/subscriptions/mail-footer`, called by the
  scheduled-mail sender for each recipient with the schedule id and the
  recipient's user id): issues a fresh one-time unsubscribe token for that
  subscription (older unused tokens for it are dropped) and returns the footer
  text with the signed link plus a pause-instead link. The sender appends the
  footer to the mail body; the mail layer expands `{{app_url}}` at send time,
  the same way `MailMessage` does. The sender must drop any recipient who
  lost the right to read the report and write a line in the delivery log —
  this endpoint answers 404 `report_subscription` for a user with no live
  subscription, which is the sender's signal to do that.
- Unsubscribe link (`GET`/`POST /reports/unsubscribe/:token`, no session):
  the confirmation page shows the link is valid; one click unsubscribes at
  once, or pauses instead. The token is one-time (using it marks it used),
  expires after `reports.unsubscribe_token_days`, and is refused after 20
  tries within an hour (429). Unsubscribing by link is audited with
  `source: 'mail_link'`; the schedule owner gets no automatic notice (the
  audit row is the record).

## What the scheduled-mail sender must do (R1-3)

The mail step that sends a scheduled report calls
`GET /reports/subscriptions/mail-footer?schedule_id=…&user_id=…` for every
recipient with a live subscription, appends the returned footer to the body,
and drops recipients the endpoint refuses, logging the drop in the delivery
log. Until R1-3 lands, no scheduled-report mail exists to carry the footer;
the owner notice mail (`export_ready`) is unchanged.

## Public route

The unsubscribe routes take no session: the signed link is the credential.
They must stay public in the session guard — add `/reports/unsubscribe/*` to
the guard's public list (the same list that carries `/ui/public/*` and
`/scim/v2/*`) when this PR lands, or the link will answer 401. The openapi
contract for these two routes carries `security: []`, like `/ui/public/identity`.

## Web

- `SubscribeButton` (props: schedule id + name) mounts on the report page
  next to the schedule control with the schedule that serves the report; when
  the report has no schedule yet the button is hidden and the schedules link
  is shown instead — a mail that does not exist cannot be subscribed to. The
  mount itself is a three-line edit to `ReportBuilder.tsx` at upload time
  (the file is not staged here because it was not re-fetched fresh from main
  in this session; see the run log).
- `/reports/subscriptions` (`MySubscriptionsPage`), `/reports/unsubscribe/:token`
  (`UnsubscribePage`, works on mobile).
