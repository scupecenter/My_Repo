# Site timeline options (EN / AR)

On a site page, the timeline shows each stage with its baseline, planned and actual dates.

- **Dependency connectors**: a line joins each stage to the date of the stage it waits for. It is red when the stage is dated before the one it waits for.
- **Baseline ghost bar**: a faint bar from the baseline date to the current date. Red tint: later than the baseline. Green tint: earlier. Hover for the number of days.

A System Admin turns each one on or off in Settings > Screens > Interface. The timeline is read only.

- **Critical path**: on by default; the summary line and the marked stages come from the critical path of the timeline. Switch it off in the same place.
- **Compare against a saved plan** (baseline picker on the site timeline): choose a saved (frozen) plan and the baseline markers and ghost bars use the dates frozen in it instead of the official baseline. Saved plans are the ones a System Admin freezes on the Workload page; nothing is changed by choosing one. The choice is in the link (`gb`).
- **Other timelines**: the cross-site timeline of the Site Master and the timeline layout of every register link the chosen date columns in the order listed and draw the link red where a later column is dated before the one it follows, with a count. The same Settings switch (connectors) applies. They have no baseline or stage chain of their own, so no ghost bars or critical path there.