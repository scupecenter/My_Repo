# Dashboard: TV mode options, text size and tab rotation (DB-P3)

What already existed: `/dashboard?tv=1` hides the sidebar and shows the Dashboard alone, refreshed every minute, Esc leaves it. This slice adds the TV mode options in the View menu ("TV mode"). Web only, no migration, no contract change.

- Text size on the wall screen: Standard 1.2x (as before), Large 1.4x, Extra large 1.6x.
- "Rotate through the tabs", OFF by default, with the time on each tab (15, 30, 60 or 120 seconds). Rotation moves through the tabs the reader may open, skips a tab without a view, wraps around, and only runs in TV mode.
- Same data and permissions as the normal page. Saved in this browser.
- Applies to: all three Dashboard tabs in TV mode.
- CI confirms: tsc, eslint, dashboardView and dashPrefs tests (rotation helper), i18n key tests, the existing TV tests.
