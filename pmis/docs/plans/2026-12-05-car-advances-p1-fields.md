# Car dispatcher and financial advances P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3). Migration 4145, mirror `db/sql/4145_car_advances_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Car dispatcher**: `driver_licence_no`, `driver_licence_expiry`, `seats` (Vehicle), `booking_approver` (user), `odometer_start`, `odometer_end`, `fuel_liters`, `trip_cost`, `cancellation_reason`, `cancellation_date` (Booking). The text links (`vehicle_id`, `site_id`, ...) stay as they are — converting them is a data migration, not a field.
- **Financial advances**: `approver` (user), `approval_date`, `budget_ref`, `settlement_date`, `write_off` (yes_no, Advance), `receipt_verified` (yes_no, Expense). No FX field: amounts are LYD by register rule.
