## 2026-12-08: Old client error purge runs only as its own named job
**Security**
- `client_error_purge()` was callable by any signed-in session and could delete client error reports and alerts older than the retention. It now refuses a call unless the signed context is a job named `client_error_purge` (migration 9364). The daily purge runs it as its own recorded job.
- Same name, owner and grants; no new table or key.
