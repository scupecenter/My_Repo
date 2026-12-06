# Plan: density and text size reach every screen (R2-1)

1. `tailwind.config.js`: every text size is its usual rem size times `--fs` (1 at standard, so standard renders as before). `styles/appearance.css`: small sets `--fs` .92, large 1.08.
2. Replace 8 fixed-pixel text classes with `text-3xs` and `text-2xs`; the site stats block follows `--fs`.
3. Guard test `styles/textSize.test.ts`: no `.tsx` may fix text in pixels again.
4. Not in this change: chart labels and one inline size (3 places). No new setting, migration or permission change.
