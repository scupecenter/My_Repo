## 2026-12-02: One shared calendar engine (ENG-28)
**Decisions**
- Every working-day count is computed by one engine, the `cal_*` functions over the work calendar. The switch in Settings > Work calendar is off by default, and with it off every behaviour stays exactly as it was.
**Added**
- Migration 3150 and contract 0.15.3150: `GET` and `PUT /settings/calendar/engine` (reason, If-Match, and `calendar_engine_update` audit) for the system admin or a `calendars` delegate, the `notif_escalation_wd` function, and a switch on the work-calendar screen in Arabic and English.
**Changed**
- `dash_build_cal` reads from `cal_is_workday` (the same flags). Notification-policy escalation counts with the default calendar engine, excluding holidays only when enabled.
**Security**
- No new table, row policy, role, or permission key, and the edit door is the existing `calendars` door. No access was widened.
