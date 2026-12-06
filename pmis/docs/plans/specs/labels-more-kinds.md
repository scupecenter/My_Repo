# Personal labels reach snags, companies and warehouse items (WH-26, migration 1513, contract 0.15.1513)

Status: BUILT locally, draft PR. Product: Telecom Site Delivery Workspace.
Consolidated list item 26 (ENG-9). Out of scope here by the owner's answer: "Start from" on site create (not approved), `label:name` search (later). Shared templates management is the sibling PR stacked on ENG-9b (#1545).

## What it adds
- Label kinds `snag`, `company` and `warehouse_item` join `site` and `register_record` (0740): the CHECK on `user_label_links.kind` and the kind lists of `label_assign` and `label_links`. No table, no routine, no grant, no permission change; labels stay personal (only the maker sees them; the screens read the record through their own checks).
- The migration is merge-safe with 1446 (labels on tasks and document slots, #1544): the constraint is rebuilt from the kinds already present plus the three new ones, and the function patch extends whichever kind list it finds, so the union wins in every apply order.
- The table standard (`StandardTable`) gains an optional `labelsKind`: a labels column (chips plus the picker of the row, so a label is made or ticked right in the list) and a "filter by my label" select in the toolbar. The column is searched and exported as the label names. Wired first on the Warehouse items list; every other StandardTable screen gets it by passing one prop.
- My labels links back to the new kinds: a snag opens its site, a company opens its Companies page, a warehouse item opens the Warehouse items tab. The task and register-record backlinks are main's and #1544's.

## Choices
- The label column reuses `LabelPicker`, so assign, create, hide and the 30-label rule behave exactly as on a site or a record.
- The filter lists the caller's labels; with one chosen, only rows carrying it stay. Clearing the search also clears the label filter (one clear button).
- `context` stays register-record-only in `label_assign` (422 otherwise), unchanged.

## Merge order with the label catalogue (1980, FR-6)
1513 applies in every order. Before the catalogue: the CHECK is rebuilt as a union and the two routines keep their static list, extended. After 1980: the routines read entity_features/entity_kinds, so nothing is patched; the three kinds arrive as `labels` rows in entity_features (snag/quality, company/contractors, warehouse_item/warehouse), entity_kinds already seeds them (0921). The API accepts any catalogue-shaped kind string; the database is the gate, same as 1980.

## Tests
Web (`standardTableLabels.test.tsx`, `labels.test.tsx`, vitest run locally, 5/5), API (`labels.test.ts`, CI is the first run), eslint clean.

## Rollout
Applies to every signed-in person (labels are personal). Does not apply to shared visibility of labels (none, by design), to tasks and document slots (#1544), or to the register grids that are not StandardTable (Companies list, site snags cards): they keep their current look until a screen passes `labelsKind`.
