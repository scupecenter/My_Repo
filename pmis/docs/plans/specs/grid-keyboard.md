# Keyboard entry and paste in the Site Master grid (R2-14)

Status: built (migration 1101, contract 0.15.1101).

Reuse: the rectangle selection of the Site Master grid, its `onEditCell` save (PATCH of the task with its version), the shared number and date checks of the server. New: `lib/gridClipboard.ts` (parse and format spreadsheet text, paste plan), key, copy and paste handlers on the grid body, one switch `ui.features.grid_keyboard`.

Choices: paste goes through the same per-cell save, so nothing is validated twice or skipped; a 500 cell cap keeps one paste from flooding the server; no paste into read-only cells; no delete key (clearing stays a typed edit).
