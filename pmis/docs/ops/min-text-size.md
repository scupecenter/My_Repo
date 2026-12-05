# Minimum text size in the Site Master grid and the Gantt views (N-014)

The Site Master grid (column filter marks, status chips, hints), the site Gantt (the "today" marker), the sites timeline and the register timeline header no longer use 10 or 11 px text; they use the 12 px size (`text-xs`). The text size setting in Identity & themes and the table density option are unchanged: density changes the row height, and text never goes below 12 px in these views. Guard: `src/styles/minText.test.ts`.
