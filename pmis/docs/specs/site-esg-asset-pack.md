# Site ESG and asset lifecycle (points 34-35)

Migration 10948 on the contract lifecycle carrier, settings `site.esg_asset`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on.
Titles are bilingual: English (title_en) and Arabic (title_ar) — الاستدامة للموقع، دورة حياة الأصل، الضمان، الصيانة.

- **34 Site ESG** (`site_esg_assessments`): per site and period — energy source, diesel litres, grid and
  solar kWh, waste and recycled kg, water, community incidents, permit status, assessor and status.
  `site_esg_json(period)` computes CO2e from the configured factors (`diesel_co2e_kg_per_litre`,
  `grid_co2e_kg_per_kwh`), renewable and recycling shares, and the score (renewable 40 + recycling 30 +
  permit 20 + community 10, capped at 100) against `esg_target_score`.
- **35 Asset lifecycle, warranty and maintenance** (`asset_lifecycle`): asset and site, kind, installed
  date, warranty start/end, maintenance interval and last maintenance, condition, replacement due date,
  owner and status (planned/in service/under maintenance/warranty claim/retired/disposed).
  `asset_lifecycle_json()` derives next maintenance (last + interval), warranty days left, and the
  warranty-expiring / maintenance-due flags banded by `warranty_alert_days` / `maintenance_alert_days`.
  While off, every function answers `not_found`.
