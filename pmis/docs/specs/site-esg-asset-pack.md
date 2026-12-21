# Site ESG and asset lifecycle (points 34-35)

Migration 10948 on the contract lifecycle carrier, settings `site.esg_asset`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on. The operational
door is on this carrier: `GET`/`PUT /site-esg-asset/settings`, `GET /site-esg-asset`,
`GET /site-esg-asset/esg`, `GET /site-esg-asset/assets` and `POST /site-esg-asset/{kind}`
(`site_esg_assessment`, `asset_lifecycle`), the Site ESG and asset lifecycle section of
Settings > Screens > Contract lifecycle (complete settings, reason, audited, off by default), and the
records section on the contract lifecycle page. Reads need the `contract_lifecycle` view grant in the
API and again in SQL, and every record is filtered in SQL (`site_esg_asset_scope_visible`) to the
caller's view regions and project memberships through its site; a record whose site reference does not
resolve into that scope is visible only to a System Admin, and a record may only be written into a
scope the caller holds.
Titles are bilingual: English (title_en) and Arabic (title_ar) — Site sustainability, asset lifecycle, warranty, maintenance.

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
