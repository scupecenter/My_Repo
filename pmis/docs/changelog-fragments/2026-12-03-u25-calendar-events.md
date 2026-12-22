## U-25: One read model for availability and calendar (step 1)

### Added
- `calendar_events(from, to, site)`: one shape for vehicle and person appointments from `register_records` and `vehicle_reservations`. It runs with the caller permissions. It includes holidays and absence (through the absence reader only), the daily plan, and SLA and PM appointments (steps 1, 3a and 3b). No table, settings key or permission.
