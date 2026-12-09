## GR-6: Fleet Compliance & Trips (migration 1138)

### إضافة
- the Fleet Compliance and Trip Log register: maintenance, registration and driver licence expiries (insurance and inspection dates already live on the vehicle record) with alerts, and distance and fuel per booking linked to the fuel advance and the site; a vehicle crash can be linked to an incident.

### Rollout
- Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Car Dispatcher by link (standing rule decGRR): vehicles, bookings and fuel advances are linked, not copied. The vehicle record already holds insurance expiry, inspection date and permit expiry: those stay there and are not duplicated here; this register adds maintenance, registration and driver licence expiries and the trip log. Expiry dates feed the expiry radar (30, 14, 7 days). Follow-ups named on this row: a vehicle-use dashboard card, and turning a vehicle crash into an incident automatically. No permission change: no grant seeded, Matrix row empty. No security settings touched.
