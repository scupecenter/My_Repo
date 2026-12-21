# Critical path on the site timeline

The timeline of a site (read only) now shows which stages set the finish date.

- Stages wait for the one before them. A stage that is already done (it has an actual date) can no longer move the finish date. Every dated stage that is still open can. Those stages are the critical path: they are marked with a red edge, and a delay in any of them moves the finish.
- The line above the bars gives the finish date, how many days it sits after (or before) the baseline finish, and which stage added the most delay on its own.
- "Added delay" of a stage is its slip against its own baseline minus the slip of the stage before it.
- Nothing is saved and no date changes. Dates change only through the usual task and gate workflow.

## Float and settings (GAP2-03)

- Each open stage now shows its **float**: the days it can slip before the finish date moves. Float 0 or less is critical (red); float up to the "near critical" limit is amber. Negative float means the stage is already past the date it needed to meet. The line above the bars counts both.
- Float is measured against the finish the baselines give (plus an optional offset), or against the site's own finish (a plain chain then shows no float).
- Settings > Screens > Interface > Critical path method (System Admin): switch it on or off, show or hide the float, the finish to measure against, the offset in days, the near critical limit and a shortest stage length.
- Display only: no date changes and nothing is saved. Dates change through the usual task and gate workflow.

