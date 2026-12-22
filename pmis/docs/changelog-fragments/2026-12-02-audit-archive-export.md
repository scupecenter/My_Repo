---
id: changelog-audit-archive-export
type: changelog-fragment
date: 2026-12-02
---
# Exporting the archived audit-log prefix

The System Admin can download the archived prefix of the audit log in CSV format through the "Archive (CSV)" button on the log page or through `POST /audit-log/archive/exports`. The export runs through the same job engine with an idempotency key, the same row limit with a clear refusal naming the exact count without truncation, a download belonging to the requester alone, and the file expires after seven days. The export's start, refusal and completion and every download are recorded in the audit log itself.
