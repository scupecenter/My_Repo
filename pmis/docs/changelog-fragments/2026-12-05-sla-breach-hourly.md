## 2026-12-05: SLA breach alert within an hour
**Change**
- SLA escalation alerts (the escalation role in the SLA rule) now run in the hourly notifications step, not in the daily job alone, so the alert arrives within an hour of the task turning red instead of waiting until the night. The alert is notification only, one notification per person and task, and the same switch in Settings > Registers > Scheduler (sla_escalation) stops it.
