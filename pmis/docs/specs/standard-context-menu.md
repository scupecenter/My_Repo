# Standard context menu

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

One menu for every list, opened by right-click, Shift + F10 or the Menu key. Shift + right-click and any text field keep the native browser menu.

## What it reuses
The row menu that already ships (`RowActions`, mounted once in the shell). It is extended, not copied.

## Items
Open, Open in a new tab, Select, Copy link, Copy value (the cell under the pointer), Copy row, and, when the element holds an enabled control marked `data-ctx-action`: Edit, Assign, Change status, Duplicate, Delete. Delete asks for a second click on "Confirm delete".

## Rights
The menu never decides what a person may do. An item exists only when the element already holds an enabled control for it. A disabled or missing control gives no item.

## Where it applies
Every table body row, ARIA row and list item with a test id, grid rows, and elements marked `data-ctx`. Actions come from the row's own enabled buttons: marked `data-ctx-action`, else a button whose test id names the action. Not in navigation, headers or `data-no-ctx`.

## Language and keys
English and Arabic labels, mirrored placement in right-to-left, arrows, Home, End, Enter, Escape.
