# Filter Only: isolate one filter value with one click

- Every multi-select filter value list (the unified filter and the AND/OR builder, through the shared ChoiceList) now shows an **Only** button on each value row (hover/focus on desktop, always visible on touch): one click isolates that value alone, applied at once with the list staying open, like Google Sheets.
- Only always isolates: in the unified filter it produces `in` with that single value and returns the negate switch to "Is any of", so the chip always matches the applied condition.
- Activation is a Settings > Display switch, `filteronly`, on by default (migration 12318 adds it to the audited `table.display` setting, seed on, optional in the PUT body so older clients keep working). Turning it off hides the button everywhere without touching applied filters.
- Arabic and English labels (`filters.only`, `filters.only_aria`, `tstd.display_filteronly`); no server contract change, no feature removed.
