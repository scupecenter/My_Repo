# U-20 callers, step 2: the approval reminder reaches the cover (migration 4822)

When the claimant of a waiting level is on leave or inactive, the existing reminder (0530) still goes only to them. `notif_cover_reminders(now, hours)` adds one reminder to the person of the claimant's oldest effective delegation (the cover of `holder_of`), same hours threshold, once per level, only when the cover is in the item's region scope. `notif_policy_tick` is patched in place to call it. Existing reminders, escalations and idle alerts are unchanged. No new key, role or widening: the delegation already exists and is effective.

`holder_cover_of(holder, day)` is the actor-free core (definer only, not granted to the app role) because the hourly job has no actor; a test compares it with `holder_of`.

Still open: `notif_escalation_tick` (escalation of an unread notice to the owner's manager line; an absent owner could escalate earlier) and the idle alert; both change who is told and need their own decision, so they stay as they are.
