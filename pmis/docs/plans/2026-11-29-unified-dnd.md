# MO-4 unified drag and drop (web only, no migration)

One layer on dnd-kit (`components/dnd/Dnd.tsx`: DndRoot, DragItem, DropZone) for every drag: ghost, dashed placeholder, lit drop zone with the screen's own hint, auto-scroll, keyboard drag (M, arrows, Enter, Escape, announced in EN/AR) and a settle animation (none under reduced motion). The layer only reports "item X dropped on zone Z": each screen keeps its own rights checks and its own save path unchanged (register board `refusal`, task board `move`, site board `moveCard`).

Done (5 of 11 native-drag files): Board.tsx (BoardGrid) with SitesBoard.tsx and RegisterViews.tsx, TasksBoard.tsx, CalendarGrid.tsx (Sites calendar and My Work calendar), and NavLayoutEditor which already used dnd-kit. Tests drive a real pointer drag through `test/dnd.ts`.
Also on the layer (R3-13 re-land): RegisterRiskMatrix (a risk dragged to a cell is re-rated through the same refusal and move as the keyboard). TileMap and PanoramaView only pan an image (`draggable={false}`): no item is moved, so there is nothing to convert.

Remaining native drag, none of which changes a status or a date: TableKit header column order, settings/RegisterColumns row order and settings/Lists value order. They reorder within one list and need a sortable (insertion point) mode that this layer does not have; kept as an owner question.
