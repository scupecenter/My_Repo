# MO-4 unified drag and drop (web only, no migration)

One layer on dnd-kit (`components/dnd/Dnd.tsx`: DndRoot, DragItem, DropZone) for every drag: ghost, dashed placeholder, lit drop zone with the screen's own hint, auto-scroll, keyboard drag (M, arrows, Enter, Escape, announced in EN/AR) and a settle animation (none under reduced motion). The layer only reports "item X dropped on zone Z": each screen keeps its own rights checks and its own save path unchanged (register board `refusal`, task board `move`, site board `moveCard`).

Done (3 of 11 native-drag files, plus NavLayoutEditor which already used dnd-kit): Board.tsx (BoardGrid, so the Sites board and the register boards), TasksBoard.tsx, and with them SitesBoard.tsx and RegisterViews.tsx. Tests drive a real pointer drag through `test/dnd.ts`.
Remaining (follow-up PRs, kept in the queue): RegisterRiskMatrix, TileMap, PanoramaView, CalendarGrid (E13 date drag and R2-6 build on it), TableKit header column drag, settings/RegisterColumns, settings/Lists.
