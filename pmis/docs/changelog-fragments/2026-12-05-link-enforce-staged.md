## 2026-12-05 — Staged link enforcement (4192)

### إضافة
- `register_link_enforce_preview()` counts, per active register link, exactly the existing rows the enforced generic rule would refuse — before anything is switched on.
- `admin_enforce_all_links('enforce', reason, version)` switches on only eligible links with a clean preview and reports every skipped link; `admin_enforce_all_links('off', …)` clears enforce/same_site everywhere (instant rollback). Both audited, same admin/reason/version as Settings > Register links.
- The Settings save door now refuses a per-link enforce flip over data that would break, and refuses the four links whose hand-written check is the rule (the optical-fiber register's procurement_record_id, financial_advances.advance_id, issues.risk_entity_id, dismantle.closing_rn_id). Switching off is never guarded.

### أمان
- The migration flips nothing: every seeded link keeps enforce/same_site OFF until an admin stages it.
