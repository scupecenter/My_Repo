## 2026-12-02 (addition): unified RAG colour-threshold engine (ENG-19, migration 4918)

**Addition**
- One engine for red/amber/green colour: `rag_colour(value, green, amber, direction)` in the database and its twin `rag` in the front end, and one threshold store `rag.thresholds` holding all threshold contexts (28 contexts) on one screen: Settings > Colour thresholds. New contexts are off by default, and migrated contexts (progress flags, saved indicator thresholds, contractor metrics and health bands) keep their previous numbers and behaviour, with previously agreed numbers shown as suggested values; writing requires the `admin.settings` permission with reason, If-Match and full audit, following the `dashboard.progress_rag` pattern.
- The five existing applications were moved to the engine with their current values remaining the defaults: board task SLA colour, `dashboard.progress_rag`, dashboard indicator colours (F20), contractor performance, and risk-matrix bands (N-077). Indicator thresholds in `GET /settings/dashboard` and indicator alert rules read the same store.
- New contexts colour only while enabled: site health on the sites board (worst colour of: percentage of tasks past due date, open notes, percentage of missing mandatory documents, percentage of SLA breaches), milestone colour in the dashboard pipeline, two warehouse contexts on the stock card (percentage of goods-receipt notes linked to a purchase order, and percentage of items below reorder level), site-health aggregation on the region row, a `rag` factor in register conditional-formatting rules colouring the cell or row through a context the user chooses, and a `delay_risk` context for the delay-risk score (consumed by N-137).
- `avg_overdue_days_open` was added to `dash_sec_milestones` (average calendar days overdue for open sites), and `wh_stock_summary` added the new warehouse numbers.

**Change**
- One vocabulary across the whole application: contractor performance level `ok` became `green` and `insufficient` became `none` (in `PerfLevel`, the performance card and comparison lines).
- Site-health calculation moved to one shared file used by the sites board and region aggregation, so there is no duplicated measurement.

**Decisions**
- A context colours only while enabled, so no colour changes on deployment; a disabled context is computed with the catalogue default numbers.
- The warehouse receipt percentage counts goods-receipt notes linked to a purchase order, because the quantity ordered in a purchase order is not structured data; the catalogue label says so explicitly.
- Milestone lateness `late_days` is the worse of the average calendar lateness of open sites and the average working days of sites completed late.
- Risk bands: the structural limit "high up to 16 and critical from 20" stayed as it was.

**Security**
- One new guarded settings key (`rag.thresholds`); no new table, no grant and no change to permissions.

**Open**
- Nothing open in this scope; the `delay_risk` context is consumed by N-137 later.
