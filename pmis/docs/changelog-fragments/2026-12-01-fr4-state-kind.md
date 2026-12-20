## 2026-12-01 (FR-4 step 1): state kind for list values (migration 1382, contract 0.15.1382)
**Addition**
- A list value now has a "kind" field within a closed set: open, progress, waiting, done, late, rejected and neutral, default neutral with a CHECK constraint in the database. It is edited from Settings > Lists within the same save, and appears in the lists payload, in register field options and in sub-list column options.
- Seeded lists filled by their codes: site, action, advance, booking, handover, invoice, equipment, vehicle and DLP warranty statuses took their kind; every "cancelled" value and severity, type and unit lists stay neutral.
- No change to permissions, routes or stored data; the record stores the value code as before. The unified StateChip component, settings colour table and generalisation guard are in the next steps. Spec: `docs/plans/specs/fr4-state-model-kind-column.md`.
