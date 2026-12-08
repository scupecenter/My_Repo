# Tools & Equipment register (C4, contract 0.15.457, migration 0597)

A site-scoped register of the project's tools and equipment: who holds each one (custodian, a user field) and when its calibration or inspection is next due.

- Key and module: `tools_equipment`. Two approval levels, several records per site. Fields in sections Equipment, Custody, Calibration and inspection, Remark.
- Lists: EquipmentCategory, EquipmentStatus, EquipmentDueKind (editable in Lists).
- Template: TPL-TOOLS-EQUIPMENT (match keys site and equipment number).
- Permissions: the Matrix row is empty in the seed. The admin names the holders; no grant is seeded.
- Expiry radar: `next_due_date` is added to the setting `expiry.radar` (30, 14, 7 days) when the register has no entry. Edit it in Settings.
- Data reset: one part (`tools_equipment`) in `data_reset_parts()`.
- Not included: a side-menu entry (nav files untouched), per-record links (register links are not on main), a date-approaching alert kind (not on main).

## Generators (FT2-11, migration 8611)

Generators are tracked in this register, not in a new one. Pick category Generator; the Generator section then holds rated kVA, fuel type (list GeneratorFuel), run hours, fuel level %, service interval in hours, run hours at last service and the next service date.

- For a generator set due kind Service and put the next service date in Next Due Date; the existing expiry radar (30, 14, 7 days) then tells the Matrix holders in the bell. The service interval and hours at last service let a reviewer see when the hours-based service falls due: due at run hours = hours at last service + interval.
- Run hours, fuel level and hours at last service are "actual" fields, so each update is kept in the record history; that history is the run and fuel log.
- Lists (Settings > Dropdown lists): GeneratorFuel, plus the new values Generator (EquipmentCategory) and Service (EquipmentDueKind).
- Custodian, site, template, data reset and permissions are the register's own. No table, grant or permission key is added.
