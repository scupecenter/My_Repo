# Expiry radar: enable the OFF sources + invoices.due_date (G-C9) — records review 2026-12-05

Migration 4201, mirror `db/sql/4201_expiry_radar_on.sql`.

`1450_expiry_radar_sources.sql` seeded five radar sources with `enabled: false` — `contractors.contract_end`, `car_dispatcher.insurance_expiry` / `permit_expiry` / `inspection_date`, `acquisition.lease_termination_notice_date` — and `expiry_radar_notify()` skips disabled entries (`1450:55-57`), so none of them ever notified. `invoices.due_date` (`184:45`), a payment-due date that ends a window, had no entry at all.

This migration switches the five on and adds `invoices.due_date` with the standard `[30,14,7]` leads, recipients `matrix`, no repeat, no overdue step. Every entry stays editable on the Settings screen (the `expiry_radar_json()` door and its PUT, 759), so an admin can tune the leads or switch a source back off — seeded active, Settings-switchable, matching the review's settings-driven direction.
