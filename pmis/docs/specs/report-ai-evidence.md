# Report AI evidence rules: field photos, maps, coverage (AI-08)

Pure deterministic rules in `report-ai-evidence.rules.ts` over the objects
this carrier already owns (source freshness, quality status, lineage,
certification). No second engine, no live model call, no new table. All
surfaces off by default (`REPORT_AI_EVIDENCE_SETTINGS`); an admin chooses and
activates, no coding.

- **Photo QC (AI-08.02)**: duplicate content hash, GPS distance from the
  visit (haversine), capture time outside the visit window and low/unknown
  quality are review signals only — never a silent rejection and never an
  official QC note without human approval. EXIF personal-data stripping is
  on in settings.
- **Defect proposals (AI-08.01)**: a proposed defect needs a label, a
  confidence in range and a position on the photo before human review.
- **Coverage (AI-08.04)**: covered percentage and gap cells are computed
  deterministically here, never by a language model. A result without a
  named source, an as-of moment and declared assumptions is refused instead
  of presenting an uncited number; stale provenance is flagged.
- **Map query plans (AI-08.03)**: a natural-language map request must become
  a declared plan (layers, citation source, as-of) before any GIS tool runs.
- **Offline field sync (AI-08.05)**: local/server divergence is a conflict
  for review; silent overwrite never happens, and no final accept/reject
  decision is made in the field.
- **Evidence gate**: sector numbers entering a governed report need a
  citation naming the lineage source, its as-of moment and the composing
  record ids; uncited numbers are refused and stale ones flagged.
- **No face recognition**: person identification from photos is forbidden
  outright (`faceRecognitionAllowed()` is always false, settings carry
  `allowed: false`).

## Not in this carrier (documented missing, with its correct carrier)

- Photo capture, stage/element classification models and the field/mobile
  surfaces belong to the Connect/field carriers; this carrier only governs
  the evidence quality, freshness and lineage of their outputs.
- GIS layers and spatial execution stay with the existing map/GIS modules;
  this module validates the query plan and computes coverage over declared
  cells, it does not replace the GIS engine.
- Contract extraction, scheduling/risk and finance review rules (AI-06/09/10)
  ride the PMO carrier (#3915) where those objects live; their numbers pass
  this carrier's evidence gate before entering a governed report.
