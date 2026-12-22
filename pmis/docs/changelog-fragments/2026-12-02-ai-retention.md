## 2026-12-02 (Added): AI log retention period (migration 1662)
**Added**
- The log of every use is kept for a limited period: Settings > AI holds the retention period in days (from 7 to 3650, default 365), and a daily sweep from the same scheduler deletes log rows older than it, and the sweep can be switched off from the scheduler's job list like any job.
- No new table and no new permission.
