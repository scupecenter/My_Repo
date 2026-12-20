## 2026-11-29 (R2-5, follow-ups): A "list" kind in the dashboard widget library (migration 0962)
**Added**
- A new kind in the library: a list of the latest 10 matching records (`chart: list`) with the same evaluator, filter, region scope and latest version. `CustomWidgetValue.rows` is optional.
- Migration 0962 widens the `chart` list in `admin_save_custom_widgets` (edited in place, repeatable). No table and no permission.
**Impact:** SQL and the API test were not run here (no database); that is on CI. The map and SLA kinds, the layout editor and charts shared with reports are later follow-ups.
