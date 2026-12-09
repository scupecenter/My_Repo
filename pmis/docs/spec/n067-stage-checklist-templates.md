# N-067 Checklist templates per stage or visit type

Status: built (web only, no migration, no API change, contract 0.15.813). Follows the project start checklist (#682, merged).

## What
A checklist for a stage or a visit type is a form template of the existing Form templates screen (Settings > Documents > Form templates). That screen already versions, approves and numbers a form made from an HTML file with placeholders, and triggers it from a task code. The new "Build a checklist" panel on that screen turns a plain list (one item per line, optional Arabic right-to-left layout) into the HTML file: the title, the site (placeholders `{{site_code}}` and `{{site_name}}` bound to `site.code` and `site.name`), each item with an empty box, and a line for the name, signature and date (the labels are Arabic in the right-to-left layout). The admin then sets the code, the document code, the task code that triggers it and the numbering, and uploads as usual.

## Rules (nothing new)
- No new table, endpoint, permission or setting. Upload, approval with a reason, retirement, versions and preview are the existing form template operations and rights.
- The generated file has no script and escapes every item.
- Ticks are on the printed or archived document, like every other form; the screen stores no per-task state.

## Code
`web/src/lib/checklistHtml.ts` (+ test), `ChecklistBuilder` in `web/src/pages/settings/FormTemplates.tsx`, EN and AR keys `ft.cl_*`. Test in `pages/library.test.tsx`.
