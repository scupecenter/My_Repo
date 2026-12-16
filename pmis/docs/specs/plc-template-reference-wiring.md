# PLC template and reference wiring (PLC-001..PLC-016, carrier #3916)

The numbered Project Life Cycle reference, the default six-stage
telecom template and the per-project copy of it, wired as a readable,
previewable surface over the pure rules already in this carrier
(`plc-core.ts`, `plc-foundation-rules.ts`).

## Surface (compute-only, writes nothing)

- `GET /pmo/plc/template` — the one reference: separated concepts
  (PLC-002), adaptable-practice labelling with no compliance claim
  (PLC-003), the six default stages each with entry/exit evidence,
  gate and owner (PLC-004), operational go-live and technical
  acceptance as distinct milestones that never substitute (PLC-005),
  template states with only `published` selectable (PLC-006), and
  the template sections (PLC-008).
- `POST /pmo/plc/template/preview` — list/timeline/tree preview
  before selection (PLC-009); copy/import/export is
  checksum-verified and never publishes or activates automatically;
  a published template is never edited in place, an edit builds the
  next version with a diff preview (PLC-007).
- `POST /pmo/plc/project-copy/preview` — choosing a template copies
  it into an independent project copy pinned to source, version and
  fingerprint (PLC-010), customised before approval inside locked
  floors with no mandatory stage/gate/evidence deleted and no
  quorum/tolerance/governance floor lowered (PLC-011, PLC-012), the
  diff against the template shown before submit with a reason for
  every material customisation (PLC-013), and submit freezing the
  copy version, settings matrix and policy; a material change after
  approval is a change request in #3915, never a write over the
  frozen copy (PLC-014). Migration to a newer template version is
  optional, previewed, approved, explicitly mapped and atomic
  (PLC-015); sites, waves and packages follow the one project plan
  with no parallel life cycle (PLC-016).

## Boundaries

PLC owns the template/version and the project copy only. Gate
decisions, quorum, WBS/Sequence/Workflow (#3873), finance/tolerance
(#3914), change/closure (#3915), risk (#3869) and central
notifications (#3889) are consumed, never duplicated; no parallel
engine and no second decision calculator (PLC-001). Bodies are
strict: no scope, permission, tenant or user field is accepted, so
none can be forged; the caller right is read live. No new table,
migration or permission key. AI/Ask stays proposal + diff + draft
only; external data stays governed read.

## Remaining (no completion claim)

Stored template/copy SQL doors, the web and mobile surfaces,
checking, exact-head audit and merging remain owed in this carrier.
PLC acceptance stays 0/72 and PLC 0/140 complete.
