# DB-P4: saved Dashboard views keep the tab, the look, and the card order and hidden cards (web only, no migration)

Row DB-P4 of the work order (re-ported from #1210 onto main; includes the audit remainder: card order and hidden cards).

## What it does
A saved view of the `dashboard` screen now also keeps: the tab (`filters.tab`), the density and the number size (`filters.density`, `filters.number_size`), and the card layout of that tab (`filters.layout`: `order` and `hidden`). Applying the view opens the tab, sets the look, and saves the layout as the reader's own layout of that tab (through the existing own-layout save, with its version check). A layout that names unknown cards is cleaned (`parseViewLayout`); old views without these keys apply as before.

## Why no DB or API change
The server already stores the quick parameters of a view as free keys in `filters` (at most 50 keys, validated per key length). The new keys ride in that field: no migration, no contract change, no grant. Sharing, versions, audit and import work as for any view.

## Rules
- Applying a view changes only the reader's own layout of the tab; the organization layout is not touched.
- Hover hints and EN/AR text unchanged.

## Rollout
- Applies to: views saved after this change; older views apply as before.
- Does not apply to: other screens, the organization layout.
- Default: nothing changes until a view is saved. Grants: none.
