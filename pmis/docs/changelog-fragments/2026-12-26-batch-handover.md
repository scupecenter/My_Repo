- Batch Handover (O&M 3/8, migration 999722): handover batches with trigger PAC, HOTO,
  FAC or LEGACY; every item (site or spare line) decides independently ACCEPT,
  ACCEPT_WITH_SNAGS or REJECT with a reason. Frozen dossiers (links + sha256 hashes,
  immutable). PAC starts DLP in warranty_dlp and transfers operational responsibility
  only; FAC needs O&M sign-off and zero critical CW/TE snags, then transfers the
  contract and releases the retention hold. Readiness/Go-No-Go/hypercare computed
  live; audit plus one idempotent Outbox row per decision. Off by default
  (Settings > Registers > Batch Handover).
