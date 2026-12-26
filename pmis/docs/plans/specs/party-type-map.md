# Party type map (LS-5, Settings fix B4, migration 1092)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

the owner, 2026-11-29 12:50: both hard-coded lists of the Settings audit become Settings-managed. This slice: the external party types.

- The Company Type dropdown of the Contractors register is already the Settings list `CompanyType` (0057, 0102). What still needed a
  migration was the conversion of such a value to the type of the external party (`external_party_type_map`, 0061, Q110): a new list
  value fell to `other` with a review alert and could not be corrected in the app.
- `GET /settings/party-type-map` shows every mapping row, the seven engine party types and the active Company Type values.
  `PUT /settings/party-type-map` (System Admin or `admin.settings` edit for all regions, reason, If-Match) adds or changes rows;
  audited as `party_type_map_update`. A row is never deleted: a mapping that should not apply is pointed at `other`, the same
  fallback an unmapped type gets. The door normalizes the source with `p4b_norm`, like the engine.
- The seven party types themselves (`cw_contractor`, `te_vendor`, `grid_power`, `optical_fiber`, `supplier`, `landlord`, `other`) stay code: they
  drive the Grid Power / Optical Fiber reads, the order eligibility and the delay attribution. Only labels (through the Company Type list) and
  new mappings are editable. Team types are already the Settings list `TeamType` (register field `contractors.team_type`) and the
  internal team types of Settings > Contractors; the `TeamKind` of a site or an order is engine semantics and stays fixed.
- Screen: Settings > Contractors > Party type map. EN/AR.
