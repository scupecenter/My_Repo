## 2026-12-05 (G10): Readiness notifications are configurable
**Added**
- Settings > Registers > Readiness notifications: a rules table (source register, optional condition on a field, next register, activation). When a record is approved, the data-entry people of the next register (from the matrix) are notified with a "register_assigned" notification. The Procurement (Optical Fiber scope) to Optical Fiber rule is the first and is enabled, so behaviour stays as it was.
- Disabled proposals: Procurement to Warehouse, Quality, Dismantle, and Issues; nothing changes until the admin enables them. Nothing is sent to whoever approved the record themselves.
- Disabled proposals for derived-value rules (PR number, PO number, and contractor from the linked procurement record) for Invoices, Meetings, and Contract items.
