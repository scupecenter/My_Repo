# DB-P2: size of the big numbers on the Dashboard (web only, no migration)

Row DB-P2 of the work order (rebased from #1201 onto main's View menu, DB-P1).

## What it does
The Dashboard View menu gets "Size of the big numbers": Standard, Large (x1.25), Extra large (x1.5). It scales only the headline figures of the cards (the `tnum` figures at text-2xl to text-5xl) from the app's own type tokens; labels and body text stay the same. Saved in this browser for the reader (`dashPrefs`), with the other View settings; "Reset" returns to Standard. The page carries `data-dash-numsize`.

## Rules
- Reader's own setting, per browser. No server value, no API, no migration, no permission.
- Default Standard (the look before this change).
- Hover hint on the control, EN and AR.

## Rollout
- Applies to: all Dashboard tabs, in the browser of the reader who sets it.
- Does not apply to: other screens, print and export, labels and body text, other readers.
- No option or grant needed.
