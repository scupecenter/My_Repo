# List and detail split view (V-3)

Migration 0943 (db/sql/0943_list_detail_options.sql), contract 0.15.943. Additive. No table, no endpoint, no permission change.

- **Component**: `components/ListDetail.tsx`, a reusable listbox plus detail pane (J/K and arrows, Escape, mouse; stacks under the list on a phone). Any later side peek must reuse it.
- **First screen**: Sites, as the `split` layout through the existing LayoutPanel `ViewOption` (`SitesListDetail.tsx`). It reads `GET /sites` with the list's filters, so region scope and row security are those of the list; the detail is `GET /sites/{id}` rendered with the existing site summary strip. The chosen site is kept in the URL (`ld`).
- **Settings**: `ui.features` section `list_detail` {width: narrow|medium|wide, open_first} in Settings > Screens > Interface. Migration 0943 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Tests**: web `ListDetail.test.tsx`, Playwright `e2e/list-detail.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: the layout on Companies, Assignments, Users and Messages (V-5); the tree grid (V-2).

## Follow-up: tasks (My Work), 2026-12-02

- My Work gains the List and detail layout (`?layout=split`): the three buckets as one list (bucket named in the row's second line), the chosen task read-only beside it with the same fields as the cards, the SLA pick of the toolbar narrows the rows, and Open raises the existing task drawer.
- ListDetail gains optional list and pane names so each screen labels its own sides; the Sites names stay the default.
- Remaining screens: documents, people, registers (one PR each).

## Rollout list (V-3, every similar place)

| Place | Layout | PR |
| --- | --- | --- |
| Sites | List and detail | #907 |
| My Work (tasks) | List and detail | #1880 |
| Site Documents tab | List and detail | #1888 |
| Registers, Contractors (a register) | List and detail in the View menu | #1890 |
| Security log (people) | List and detail | #2207 |

Not in V-3: Companies, Assignments, Users and Messages (V-5) and the tree grid (V-2). They have their own rows. A place that is not in this list has no list and detail layout yet.

