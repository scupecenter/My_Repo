# U-20 rest: the holder answer for a list (migration 4813)

Adds `holders_of(kind, refs[])` and `GET /holders/{kind}?refs=` (up to 200 ids). Each id goes through `holder_of`, so holder, availability, cover and region rules are exactly the single answer. Read only. No table, no policy, no permission key, no role, no access widening.

Purpose: the inbox, the dashboard bottleneck card, reminders and escalations ask once for a page of things instead of once per thing.

Not in this step (each caller switches in its own change, so any behaviour change is reviewed there): wiring those four callers, the approver stand-in prompt (no store yet), the shared daily-plan claim answer beyond the existing `daily_plan` kind.
