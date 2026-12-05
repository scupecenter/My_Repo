# List and detail split view (V-3)

Migration 0943 (db/sql/943_list_detail_options.sql), contract 0.15.943. Additive. No table, no endpoint, no permission change.

- **Component**: `components/ListDetail.tsx`, a reusable listbox plus detail pane (J/K and arrows, Escape, mouse; stacks under the list on a phone). Any later side peek must reuse it.
- **First screen**: Sites, as the `split` layout through the existing LayoutPanel `ViewOption` (`SitesListDetail.tsx`). It reads `GET /sites` with the list's filters, so region scope and row security are those of the list; the detail is `GET /sites/{id}` rendered with the existing site summary strip. The chosen site is kept in the URL (`ld`).
- **Settings**: `ui.features` section `list_detail` {width: narrow|medium|wide, open_first} in Settings > Screens > Interface. Migration 0943 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Tests**: web `ListDetail.test.tsx`, Playwright `e2e/list-detail.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: the layout on Companies, Assignments, Users and Messages (V-5); the tree grid (V-2).
