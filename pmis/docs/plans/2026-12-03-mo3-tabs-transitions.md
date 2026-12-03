# Plan: sliding tab underline and list-to-record transition (MO-3 part 2)

1. `TabList` primitive: one underline slides between tabs at panel time and follows the strip size (ResizeObserver). Tabs keep their role, aria-selected and links; until measured and under reduced motion the tab own underline shows. Applied to the 9 underline-style strips.
2. `RecordLink`: links to `/sites/:id` in lists navigate inside `document.startViewTransition` (cross-fade, page time); plain left click only. Applied to every list-to-site link (21 files, 23 links).
3. No transition under reduced motion, motion level off or reduced, or no browser support; navigation is never delayed.
4. Builds on #929 (base feat/motion-panels). No API, migration or permission change.
