# PageHeader batch 4 (unification decision 4)

Status: draft. No migration, no contract change. Web only.

More pages move onto the shared `PageHeader`, and the component takes what those pages need.

## What it does

- `PageHeader` gains `titleTestid` (a test id on the h1, so older tests keep finding the title by it), and `title` accepts a ReactNode (plain text still works; `PageHelp` falls back to an empty title for non-text titles).
- The settings gear and the page actions are hidden when printing (`print:hidden`).
- Batch 4 pages on the shared header: AsBuiltItems, Dashboard, Matrix, RegisterBatch, Site, UserDetail, Users.

## Out of scope

- Changing any page's own buttons or settings wiring.
- Pages in later batches.
