# Quality NCR/CAPA effectiveness (0.15.11990)

- Failed QC/ITP inspection raises its one non-conformance in the Quality
  register (idempotent per failure event), with root cause,
  corrective/preventive action, owner and SLA due date on the record.
- CAPA closure needs evidence, a passed approved re-inspection, an
  effectiveness check due, and an independent reviewer; a critical
  open NCR blocks acceptance/readiness approval for its site.
- Settings `ui.features.quality_capa` (severity, SLA, independence,
  blocking, recheck); migration 11990 with its `db/sql` mirror.
