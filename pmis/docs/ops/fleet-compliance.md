# Fleet Compliance & Trips register (GR-6, migration 1138)

Compliance rows (maintenance, registration, driver licence) with the expiry date, and trip rows with distance and fuel per booking. Vehicle types, alert days and fuel rates are Settings lists.

- Key and module: `fleet_compliance`. Two approval levels, several records per site. Template: `TPL-FLEET-COMPLIANCE`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`fleet_compliance`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Car Dispatcher by link (standing rule decGRR): vehicles, bookings and fuel advances are linked, not copied. The vehicle record already holds insurance expiry, inspection date and permit expiry: those stay there and are not duplicated here; this register adds maintenance, registration and driver licence expiries and the trip log. Expiry dates feed the expiry radar (30, 14, 7 days). Follow-ups named on this row: a vehicle-use dashboard card, and turning a vehicle crash into an incident automatically. No permission change: no grant seeded, Matrix row empty. No security settings touched.
