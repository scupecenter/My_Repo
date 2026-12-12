# Copy with headers, multiple ranges, paste preview and header matching (C3-3)

In a register's grid view (with spreadsheet editing on in Display), click selects a cell, Shift+click or
Shift+arrows extend a range, and Ctrl/Cmd+click adds another range. Each range is highlighted and the bar
above the grid announces how many cells are selected. Enter opens the record, F2 edits the cell, Escape
clears the selection. On touch screens the Copy range button replaces Ctrl+click.

Copy (Ctrl+C) and Copy with headers (Ctrl+Shift+C, the bar button, or the context menu) put the selected
ranges on the clipboard as tab-separated text. With headers, each range is preceded by the visible column
names in the current language — never internal codes — so the block pastes into a spreadsheet or a report
as it shows, and pastes back into the grid by header matching. Copy is a read: it carries only what the
person may already see (view right and zones).

The context menu (right-click, the Menu key, Shift+F10, or a long press) offers Copy, Copy with headers,
Fill down and Cut over the selection, disabling what does not apply. Paste is deliberately not in the menu:
a browser will not let a menu read the clipboard, so Ctrl+V stays the paste path and the menu says so.
The menu is keyboard- and screen-reader-operable and follows the page direction (RTL included).

Pasting a block whose first row names columns matches columns by header name, never by position: exact
visible names (English or Arabic), similar spellings, built-in Arabic/English synonyms, the organisation
column synonyms (Settings > Imports > Column names, per register), and the person's saved mapping for the
register and source. A computed/derived or locked column is refused as a target. An unmatched column is
shown skipped with its reason and can be pointed at a column by hand in the preview; the mapping can be
saved for the register so the next paste from the same source maps itself.

Before anything is written, the paste preview shows the mapping (source column, register column, how it
matched), how many cells will be written and how many skipped with each reason — frozen (locked) records,
no edit right, a value that does not read as the column type, empty cells, cells past the loaded rows.
The preview writes nothing; cancelling is not audited as a write. It opens automatically above the
organisation threshold (Settings > Screens > Tables: mandatory preview on by default, threshold 100 cells,
1 to 5,000) and always when a column is unmatched or refused. The dialog is responsive on a phone. The
confirmed cells write through the normal record update, so the server validates every cell again; one
undo restores the before values. A block over 5,000 cells is refused whole. This is light paste only —
large imports stay in the Data Hub.

The risk register is the first application: spreadsheet headers for risk, probability, impact, exposure,
owner, response and status match in Arabic and English, probability/impact words (low/medium/high,
منخفض/متوسط/عالي) convert to the register values, exposure (computed) is refused as a target, and a
locked risk's cells are shown skipped. Every confirmed paste, fill down or cut is recorded as one bulk
operation under one bulk_action_id, next to the per-record audit rows.

Settings (Settings > Screens > Tables): paste preview mandatory (on), paste preview threshold (100),
header matching (on). Column synonyms are customised per register in Settings > Imports > Column names;
saved mappings are per person, register and source.
