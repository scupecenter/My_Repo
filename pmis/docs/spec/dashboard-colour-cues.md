# Dashboard colour follow-up and shape cues (DB item 11)

Status colours are not changed (locked). This follows the personal Appearance and adds a second cue next to colour.

- Charts redraw when the personal Accent or Contrast changes, not only on theme, direction or language (`EChart` environment key now includes `data-ui-accent` and `data-ui-contrast`).
- The compare card progress bar uses the accent token instead of a fixed teal.
- Labels on filled bars (treemap, pipeline funnel) pick white or near black by the fill luminance (`labelOn`), so they read on any accent or theme.
- Shape cues: a small glyph beside the status chips of the dashboard (check = completed or on track, triangle = at risk or missing update, cross = cancelled or off track, pause = on hold, dot = open). On the map a late site is a diamond and an on-hold site a square; others stay circles. Colour, ring and pulse are unchanged.
- No API, migration or permission change.
