## 2026-12-02 (added): "Compare with" on the finance and operations cards (DB-P10b, step 3)
**Added**
- `GET /dashboard/ops` accepts an optional `ref_date` parameter, and rebuilds invoices, pending warehouse, stagnant items, change requests and finance for a past day from the approved versions. Without the parameter nothing changes.
- On the dashboard, when a period is chosen and the "all cards" option is enabled, the change shows beside the total of these cards. The option is off by default.
- Limits: records deleted or moved to another region after that day are not restored, plan and budget values are not restored, and the pending-warehouse breakdown by status is unavailable for a past day.
