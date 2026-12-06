# Dashboard: saved views keep tab and look (DB-P4)

The existing server-side saved views of the Dashboard (named, per user, shared with roles, groups, people or everyone through the existing share flow) now also keep the tab and the reader's look (density, number size). Applying a view switches to its tab (if the reader may see it) and sets the look. Older views without these keys leave the current ones unchanged. No new API, no migration: sharing by role uses the existing SavedViews share dialog and endpoints.

- Applies to: Dashboard saved views (all tabs).
- Remaining: card order and hidden cards stay in the per-tab layout of Settings (server-stored, not per view); folding them into a view needs a new field in the view contract.
- Tests: `dashboardViewLayout.test.ts`.
