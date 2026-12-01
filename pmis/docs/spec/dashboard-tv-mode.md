# DB-P3: TV mode text size and optional tab rotation (web only, no migration)

Row DB-P3 of the work order (re-ported from #1206 onto main).

## What it does
`/dashboard?tv=1` is the wall-screen view. The View menu sets the TV text zoom (Standard x1.2, Large x1.4, Extra large x1.6) and an optional rotation through the visible tabs every 15, 30, 60 or 120 seconds. Rotation is OFF by default. Saved in this browser (`dashPrefs`).

## Rules
- Reader's own setting, per browser. No API, no migration, no permission.
- Rotation only runs while TV mode is on; it skips to the first tab when the current tab left the list.
- Hover hints, EN and AR.

## Rollout
- Applies to: the Dashboard in TV mode, in the browser that sets it.
- Does not apply to: normal mode, other screens, other readers.
- Default: zoom Standard, rotation off. Grants: none.
