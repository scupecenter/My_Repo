# Spec: Lists library, tree view, private copy and in-place rename

Status: BUILT in this PR (draft). Settings, Lists tab (`apps/web/src/pages/settings/Lists.tsx`).

## Agreed requirements
- The library shows its tree: a dependent list (one with a `parent_catalogue`) sits indented under its parent, with a child marker. Typing in the filter returns to the flat list.
- In-place rename in the name cell: pencil opens an inline editor for the EN/AR names; the reason is optional (a default goes when empty). Same PATCH as the full edit, with the version guard.
- Private copy: a copy button per row opens a dialog (code, EN/AR names prefilled and editable). The copy is a new draft list carrying every value of the source, bound to no column yet; made through the existing create-list and add-value endpoints, never a new endpoint.
- EN and AR labels for every new string.

## Standing rules that apply
- Anything configurable goes in Settings. Every screen follows the UI standards.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit.
- No new endpoint and no contract change: the copy composes the existing endpoints.

## Source
Brief from the project lead relayed 2026-12-04 16:05 (Africa/Tripoli), items of `docs/plans/2026-11-25-columns-and-direct-edit.md` (line 41).

## Tests
`apps/web/src/pages/settings/Lists.tree.test.tsx`: the tree and the flat filter, the rename, the copy with its values.
