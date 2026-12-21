# The unified "Layout" panel — decision V1 (2026-11-27)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The first decision from the display-patterns gap analysis (2026-11-27): merge the view switcher, the density button and the view menu into one "Layout" panel, with the same component on every screen that has views. The panel shows only the options of the current pattern: display options (density, font size, alignment, wrapping, pinning, layout) for table patterns, and board grouping and lanes while in board pattern.

## The component

`apps/web/src/components/LayoutPanel.tsx` — one button in the toolbar (icon + current view name) opens a panel with three sections that appear as appropriate:

1. **View** (`views`): the list of patterns with the same keyboard model as before (arrows/Home/End, Enter selects, Escape closes and returns focus). Each pattern keeps the test id its button had.
2. **Options for this view** (`options`): passed by the screen only while in its pattern (register board grouping and lanes, site board lanes).
3. **Display** (`table`): the familiar Display section (density, size, alignment, wrapping, pinning, layout, restore, and a settings link for those with the right) — only when the current pattern is a table.

`ViewMenu` was deleted: the panel replaces it. `DisplayMenu` and `DensityToggle` remain for screens that have not moved yet (the next batch). `TableToolbar` gains a `layout` slot in the switcher's place, and the panel counts as "display" and "density" in the benchmark flags.

## Screens

| Screen | State |
|---|---|
| Site Master and all its lists, lanes and views (6 patterns) | Included |
| Every register and record (21 registers, 4 patterns) | Included |
| My Work | The two-button switcher stays — decision V7 later unifies it onto the panel |
| Site page (list/timeline), Archive, Approvals, Daily Plan | Next batch (panel without a patterns section, or with its patterns) |
| Timeline date-columns picker | Stays inside the timeline component: content setting like filters, not a layout option |
| Columns picker (ColumnMenu) | Stays an independent button in the bar |

## Integration points (no isolation)

- **Saved views:** the pattern, the board options (board_by/lane) and the Display options enter saved views as today (same stores).
- **Per-user saving:** the pattern on the server (`lib/viewPreference`, draft `form.viewpref.<screen>`), and Display options with the column preferences per user and screen.
- **Settings:** defaults from Settings > Screens > Tables, and the link shows only to holders of `admin.settings`. The ongoing "default view per screen" work feeds the panel (the default stays a fallback as today).
- **Permissions and filters:** every pattern shows the same records with the same rights (no change).
- **Export:** "Export current view" follows the pattern and filters as today.
- **EN/AR/RTL:** `layout.*` keys in both languages; the panel and menus checked in Arabic.

## Extension (V2 and after)

A new pattern = a new `ViewOption` + `options` items passed while in the pattern, with no change to the panel: Calendar (V2) adds a "date field" option, Chart (V4) adds axis and scale, card size (V6) joins the board options section, and the value-colouring switch (V8) joins the Display section.

## Out of scope

V2–V10 are later decisions in independent PRs: calendar, chart as a pattern, unifying My Work (V7), record-open option (V5), generalising the timeline (V3), card size (V6), tracking value colouring (V8). Gallery and Feed were approved 2026-11-28 (V9 and V10, the last two sections).

## V8: value-colouring switch (2026-11-28, 0.15.573)

Item 15 (#321) colours list values in register cells with the option colour the admin sets in Settings ← Lists. V8 makes colouring a personal option: the Display section of the "Layout" panel gains a "Colour values" slot (`display-colors`), per user and screen with the rest of the Display options (the same table-preferences store, so it enters saved views as today), default on. Turning it off draws plain text as before item 15: the stored colour is untouched, and the organisation defaults do not carry the switch (personal only, it does not go out in the settings payload). No contract and no migration: front end only.

## V6: card size (2026-11-28, 0.15.574)

Board cards (Site Master and every register) gain a personal size: small / comfortable / large. The switch is in the board options section of the "Layout" panel while in board pattern (`display-card-*`), stored with the Display preferences per user and screen so it enters saved views as today, default "comfortable" (the state before V6). `BoardGrid` takes `size` and widens/narrows cell air and card spacing, and the site and register cards adjust their padding and text size. No contract and no migration: front end only.

## V3: generalising the timeline (2026-11-28, 0.15.575)

The timeline that was for Site Master now covers every register with a date field: a "Timeline" pattern in the "Layout" panel (`register-layout-timeline`), a row for each displayed record (same filters, up to ALL_CAP like board and map), a marker for each chosen date field, a bar from the first to the last, and a today line. Fields are chosen inside the component (`tl` in the URL, up to eight, first four by default) just as the Site Master columns picker stayed inside its component (a content setting, not a layout option), and `tl` enters saved views like the other layout keys. The drawing model `lib/timeline` was generalised from the master's numeric columns to any text key, so master and registers use it together. Read-only: a date changes through its record. No contract and no migration: front end only.

## V2: calendar as a view pattern (PR3, same day)

The calendar became a pattern in the panel on a shared month grid (`CalendarGrid`): Site Master and all registers with a "date field" option (`calf` per user and screen, enters saved views), and an operational calendar rebuilt on the same grid with the same ids. The grid is `dir=ltr` in both languages with full Arabic texts. Excluded: the Daily Plan calendar (later batch).

## Second batch (PR2, same day)

The panel now covers the rest of the screens that were on the view menu or density switch: the site page (the list/timeline switcher entered the panel in both table and timeline modes, with the same ids `site-layout-list`/`site-layout-timeline`), Approvals, My Work (the list/board switcher stays outside the panel until V7), Daily Plan (the density switch became the panel and the table gained `displayAttrs` so size, alignment and wrapping options work), and the Library Archive. `DisplayMenu` and `DensityToggle` were deleted for good: no second reference for the panel other than `LayoutPanel`.

## V5: opening a record as a full page (personal choice, same day)

Each user chooses where a register record opens when its row is clicked: the side drawer (the default as before) or a full page at its own address `/registers/:key/records/:id`. The choice is in Settings ← Screens ← Records: personal (not an organisation default and not per screen), saved on the server in the user's own drafts store like the remembered view preference (`form.viewpref.open-record`), so it follows them to every device, and needs no reason and no audit log. The page draws the same drawer body (`RegisterRecordBody`): fields, documents, comments, history and all actions are identical in both modes, and the page's close button returns to the register. The explicit `?record=` address always opens the drawer so a shared link keeps its meaning, and "New" stays a drawer in both cases. No new table and no new endpoint: no migration and no contract change.

## P3: Approvals control rows (four to two)
Inside the list card: row 1 holds the tabs, the quick filters (colours, stale) and the sort; Select all moved into the list header directly above the list (`approvals-list-header`). With the page toolbar that is two control rows in place of four. Behaviour, test ids and Tab order inside each group are unchanged; Select all now comes after the filters.

## P4: one place for density
`ColumnMenu` takes `density` (default true). Screens that carry the Layout panel (Sites, Register vertical, My Work, Daily Plan, Archive, TaskGrid) pass `density={false}`: Display > Density in the panel is the only control. Screens without the panel (StandardTable users, Audit log, System log, Field changes) keep the Columns-menu density until they get the panel (item d).

## V9: Gallery as a view pattern on every register (2026-11-28)

Rejected in the first analysis then approved after it: Gallery is a flat card grid on every register (a "Gallery" option in the view menu after Board, `register-layout-gallery`), with no grouping: the current filters' records in list order up to ALL_CAP like board and map. The card: site code, title (first visible list field with a value), up to three other list fields as "label: value" (their cells follow the V8 value-colouring switch), status, region, register type, and the lock badge. Read-only: clicking a card opens the record (drawer or page per V5), and the choice enters saved views and the page URL (`layout=gallery`) like the other patterns. Card size (V6) extends here when the branches meet (independent PR).

## V10: Feed as a view pattern on every register (2026-11-28)

Rejected in the first analysis then approved after it: Feed is a list with the newest activity first (by last update, then creation when absent) on every register, a "Feed" option in the view menu after Board (`register-layout-feed`), one line for each record of the current filters up to ALL_CAP like board and map. The line: site code, title (first visible list field with a value), status, region, register type, lock badge, and relative time in the user's language. Read-only: clicking a line opens the record (drawer or page per V5), and the choice enters saved views and the page URL (`layout=feed`) like the other patterns.
