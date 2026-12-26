# O&M PAC/DLP/FAC handover (999722, O&M/ALM PR3)

- Batch handover per site + discipline (CW/TE independent), trigger PAC/HOTO/FAC/
  LEGACY_HOTO_BACKFILL, same site row and project_id, off by default (`om.handover`).
- Independent per-item ACCEPT/ACCEPT_WITH_SNAGS/REJECT with mandatory reason;
  frozen versioned dossier (links + SHA-256, append-only); atomic custody transfer
  for accepted items only into the append-only `custody_transfers` ledger.
- Operational Readiness score, Go/No-Go gate, Hypercare window; DLP alerts 60/30/7
  in the daily job; Outbox pac/fac/handover events; AI proposal-only can_execute=false.
