# Loading polish (EN / AR)

While data is on its way, the app shows a skeleton - grey blocks in the shape and size of the text, table or list that is coming - with a gentle shimmer sweep, instead of a bare "Loading..." line. The page no longer jumps when the content arrives.

- **Numbers count up**: the totals of the dashboard and the KPI tiles count up to their value once, the first time they load. A refresh keeps the old figure and swaps it quietly - no skeleton, no count-up again.
- **Charts draw up once**: the bars and lines of a chart draw up to their values the first time they load. A refresh slides them to the new values, without drawing them again. While a chart is on its way, a grey placeholder in the shape of bars holds its space.
- **Saving**: the save dialogs show a small spinning ring inside the save button while the save runs.

A System Admin controls this in Settings > Screens > Interface: the whole polish on or off, and the animation level (Full or Subtle; Subtle keeps the skeleton blocks still and shortens the count-up). Anyone who prefers reduced motion - in the operating system or in Settings > Screens > Motion - gets still blocks and instant numbers regardless.
