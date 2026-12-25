# O&M Site Hub hierarchy and custody ledger (999721, O&M PR 2/8)

Off by default. A System Admin enables O&M in Settings (`om.enabled`, with
`om.hierarchy`, `om.custody`, `om.roles`, `om.default_transfer_trigger`,
`om.default_dlp_months`, `om.dlp_expiry_alert_days`,
`om.fac_requires_zero_critical_snags`,
`om.auto_route_dlp_fault_to_contractor`, `om.work_types_catalog`,
`om.cost_class_rules`, `om.workspace_default_by_role`,
`om.enable_customer_sites_hierarchy`; `om.sla_policies` is registered by
999728 in O&M carrier 5/8) through `PUT /settings/om`
(reason, step-up, If-Match, audited); the admin/break-glass escalation
guards cannot be switched off.

- Hierarchy lives on the existing `sites` table: `parent_site_id`,
  `root_site_id` (derived, cascaded), `node_class`
  (`root|branch|site|sub_site`), `customer_id` to `external_parties` of
  type `customer`. `sites.project_id` is unchanged; a cross-project parent
  is refused unless `om.hierarchy.allow_cross_project` is on. Cycles,
  self-parenting, customer mismatch and depth beyond
  `om.hierarchy.max_depth` are refused by the guard trigger.
- `custody_transfers` is the one append-only ledger keyed by
  `(site_id, discipline)`, both axes per row (`contract_owner_party_id`,
  `operational_custody_party_id`) plus previous holders, phase,
  verification, evidence, reason and actor. UPDATE/DELETE are refused;
  a correction is a new row with `supersedes_id`. The latest row per key
  (`custody_current`, `GET /om/sites/{id}/custody`) is the current state;
  with no row the state is `LEGACY_UNVERIFIED` / `DELIVERY`.
- Doors: `GET /om/custody`, `GET|PUT /settings/om`,
  `GET|PUT /om/sites/{id}/hierarchy`, `GET /om/sites/{id}/custody`,
  `POST /om/sites/{id}/custody/transfers`,
  `GET /om/sites/{id}/custody/history` (view_audit). Screen: `/om/custody`.
- Roles `OM_MANAGER`, `OM_CUSTODY_OFFICER`, `OM_ENGINEER`, `OM_VIEWER`,
  `OM_TECHNICIAN`, `OM_DISPATCHER`, `DLP_COORDINATOR`, `DELIVERY_PM`,
  `EXECUTING_CONTRACTOR` and `EXTERNAL_CUSTOMER` are seeded least-privilege
  (sites only, no all-regions/all-modules;
  `EXECUTING_CONTRACTOR`/`EXTERNAL_CUSTOMER` have
  `can_hold_matrix_levels=false`). Dynamic `OM_*` and named-position
  roles/profiles cannot gain administer/manage_users/
  view_security_log or admin modules; break-glass and System Admin
  separation is enforced both ways.
- `custody_transfers` has FORCE RLS (definer-only policy plus restrictive
  project isolation) and no table grant to the app roles. AI review is
  proposal-only (`om_custody_review`, `can_execute=false`, human decides).
