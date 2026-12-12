# Derived O&M handover state (G-11)

The Readiness & Handover register (`readiness_handover`, one record per site) already is the per-site O&M handover: on-air controls dates, HOTO package date, access and keys handover date, O&M checklist, O&M acceptance date and the approved N/A path. No new record, table or follow-up list is added.

## What is added (migration 3330)
- Two derived fields on that register, never typed (field_read_only, Q45): `handover_state` and `handover_date`. A BEFORE trigger on `register_records` fills them from the record's own fields, the pattern of the HLC link fields and `in_service_date`.
- State, first match wins: Accepted (O&M acceptance date) / N/A (reason and approver) / Handed over (HOTO package date and access and keys date) / Ready (power-safe and uplink-ready dates) / In preparation (any of those, the checklist or an N/A reason) / Not started.
- `handover_date` is the later of the HOTO package date and the access and keys date, the rule Site Master already uses for HOTO Package Date.
- Site Master: an added column "O&M Handover State" (source note `G-11 handover state`), fed from the same record by an extra tuple in the register branch of `site_master_values`.
- Switch: setting `handover.state`, OFF by default; `GET/PUT /settings/om-handover` (System Admin, reason, If-Match, audited); Settings > Dashboard card. ON activates the two fields and the Master column and fills every existing record; OFF deactivates them and strips the two values. The project-wide `views.om_team_assigned` switch is not touched.
- Not in this change: stock following handover (not approved).

## Permissions
No new table, RLS, role or permission key. The fields are read under the register's own rules; the Master column follows the Site Master's own rules. The switch is System Admin only.
