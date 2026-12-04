# Plan: applied filters as a pill row (LI-5)

1. `UnifiedFilter`: the applied filters sit in a light full-width row under the toolbar with a count (`filters.count`, EN and AR), a removable pill per filter (click edits, x removes) and Clear all.
2. Same filter state, URL parameter and test ids; nothing about what is filtered changes.
3. Not in this change: DS-9 (label above the field, fixed grid, More, phone bottom sheet), and the toolbar and phone filters of the Layout work.
4. Stacked on #924. No API, migration or permission change.
