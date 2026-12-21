## 2026-11-30 (S-4): Rate-limit counters are stored in the database
**Security**
- Sign-in attempts, two-step verification, password recovery, invitations, public pages, export, import, and search are now counted in the `rate_limit_events` table in PostgreSQL instead of service memory, so the counters are not reset when the API restarts and several instances share them. No Redis and no new service.
- The same values, still in Settings > Security > Limits. If the database cannot be read, the route answers with a server error instead of working without a limit.
- New migration 1380 (a small table with no personal data: an address, a user number, or a masked identifier, and a time). No change to rights.
