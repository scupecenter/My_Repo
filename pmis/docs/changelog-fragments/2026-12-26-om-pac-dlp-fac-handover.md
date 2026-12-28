# O&M PAC/DLP/FAC handover (999722, O&M/ALM PR3)

- Batch handover per site + discipline (CW/TE independent), trigger PAC/HOTO/FAC/
  LEGACY_HOTO_BACKFILL, same site row and project_id, off by default (`om.handover`).
- Independent per-item ACCEPT/ACCEPT_WITH_SNAGS/REJECT with mandatory reason;
  frozen versioned dossier (links + SHA-256, append-only); atomic custody transfer
  for accepted items only into the append-only `custody_transfers` ledger.
- Operational Readiness score, Go/No-Go gate, Hypercare window; DLP alerts 60/30/7
  in the daily job; Outbox pac/fac/handover events; AI proposal-only can_execute=false.
- The four handover/custody tables are created once by 999721 (PR2, merges
  first); 999722 only expands them. Readiness link (item 33), signed BIM/IFC
  dossier entries and the asset lifecycle state machine are wired in the doors.
- One door, one key (`om.handover`): spare lines ride the same batch; PAC
  starts DLP in warranty_dlp and moves operational responsibility only; FAC
  needs O&M sign-off and zero critical snags, then transfers the contract
  and releases retention. Readiness is the mandatory readiness_handover
  register record (no parallel table); BIM/IFC files are uploaded and
  sniffed/hashed on the server before freezing.
