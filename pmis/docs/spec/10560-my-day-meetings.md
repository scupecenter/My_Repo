# C5-13 — Today's meetings/appointments box in "My Day" (migration 10560, contract 0.15.10560)

## The calendar source, verified in build

A calendar source **does** exist: the **meetings register** (`register_key = 'meetings'`,
`register_definitions` enabled, site-scoped false) — `meeting_date` + `title`, with
`organiser` / `attendee_users`. It is the same source the personal calendar feed reads
(migration 1444, `calendar_feed_events`, branch `meeting`). No new source is built, and the
"drop the box" branch of the spec does not apply.

## What it builds

- `GET /me/day/meetings` (`MyDayMeetings`): today's meetings of the caller — organiser or
  attendee — with the day window in the caller's timezone (their do-not-disturb timezone
  when set, else the notification policy timezone, else `Africa/Tripoli`). Up to
  `meetings_limit` items (default 8, 1–24) with `total` and `more`; each item carries
  `id`, `title`, `start_at` (null for a date-only meeting), `site_code`, `link`
  (`/registers/meetings/records/<id>`) and `now` — true while the meeting is happening
  (start .. start + 1 hour, only when the meeting carries a time). A caller with no
  meetings today gets an empty list, never an error; when the register is not defined
  `available` is false and the box hides.
- Settings: `ui.features` section `my_day` gains `meetings_box` (boolean, default true)
  and `meetings_limit` (1–24, default 8) — Settings > Screens > Interface, next to the
  strip switch and the change window; validated closed like the other keys.
- Web: `MyDayMeetingsBox` — the seventh box of the My Day page (M5-7, `/my-work/my-day`),
  mounted there; the meeting happening now is flagged first, then the rest in time order,
  then "and N more". Hidden when the My Day strip is off, when `meetings_box` is off, or
  when no source exists. Responsive through the same web interface (mobile included).
- Tests: API (`my-day-meetings.test.ts` — 401, the empty shape, the settings seed) and
  web (`myDayMeetingsBox.test.tsx` — items, the now flag, the remainder, the empty state,
  the no-source state). Existing seed expectations updated (`my-day.test.ts`,
  `ui-features.test.ts`).

## Stacking

Branches from main. **Merge after M5-7** (the My Day page that mounts the box). The API,
settings and component are complete and usable on their own before that.
