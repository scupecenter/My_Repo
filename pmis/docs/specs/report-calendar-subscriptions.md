# Scheduling calendar and delivery subscriptions (11712)

Verified existing first, not rebuilt: scheduled reports with send hour, recipient grant checks, one retry, My schedules, test send and ownership transfer; report alerts; scheduled PMO packs (0896/0900, this carrier). Self-subscribe to an existing schedule with mail unsubscribe is its own carrier (10303, #3944).

Genuinely new here:

- **Scheduling calendar (8424)**: `GET /exports/schedules/calendar` expands the caller's schedules and subscriptions over a window of at most 62 days, grouped by day with load, weekend flags (weekend days are a setting, Friday/Saturday by default), holiday flags with a flag/skip/next-working-day policy (holidays are a setting; the due door answers nothing on a skipped holiday), same-hour and recipient conflicts at a configured threshold, missed-run alerts past the configured window, and pause/resume from the calendar. The panel sits on Settings > Scheduled export.
- **Definition version pin/follow (8422)**: a subscription pins a definition version or follows the published version; `schedule_version_mode` is the default setting and the calendar shows the version and mode per occurrence.
- **Delivery subscriptions**: a user subscribes themselves to a report, a saved design or a pack with their own cadence, send hour, format, channel, digest grouping and saved-layout descriptor, so the delivered file carries the same layout as screen, print and export. Pause, resume and remove are the subscriber's own. Off by default.
- **Delivery contract**: `report_subscription_due_json(day)` answers due descriptors (digest grouped per user) for the existing schedule/export engine; grants are re-checked at send time and a subscription never widens access. `report_subscription_mark_sent` records the send.
- **Full settings**: `reports.calendar_subscriptions` with a guarded write door (System Admin, reason, If-Match, audit): calendar and subscription switches, per-user cap, conflict threshold, weekend days, digest, default send hour, allowed formats and channels. An admin chooses and activates; no coding.
