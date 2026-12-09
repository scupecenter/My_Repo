# Rollout scan for F1 entity registry, F2 link store, F3 state model (decRC-1)
Status: docs and test only. No migration, table, column, role, policy or permission key. Nothing here is built behind the scenes.

## Rule
decRC-1: for each feature, scan every similar place (each register and each entity kind), apply the feature there or list the place with a reason. No partial rollout.

## What exists on main (checked in code)
- **F1 entity registry (`entity_kinds` + `entity_ref`)**: not built. Today the only list of entity kinds is the constant `ENTITY_KINDS` in `apps/api/src/relations/entity-related.rules.ts` (site, company, task, snag, document, warehouse_item). A new table is HELD for Ahmed's own yes; this PR does not add it.
- **F2 link store**: declared register links (`register_links`, the Settings > Register links catalogue) and `record_links` for site master links. A link column is made from the column dialog (`link-column-type.md`).
- **F3 state model**: `register_records.state` with five states, shared by every register. A Lists "kind" column and editable labels/colours are not built.

## Entity kinds (F1) vs the places that would use the registry
| Entity kind | Where it is read today | F1 rollout | Reason |
|---|---|---|---|
| site | Site page panel, `GET /entities/site/{id}/related` | needs the new table | read by the constant, one more place to move |
| company | Company page | needs the new table | same |
| task | task drawer | needs the new table | same |
| snag | Related button on snag cards | needs the new table | same |
| document | Site > Documents rows | needs the new table | same |
| warehouse_item | warehouse item rows | needs the new table | same |
| register records (31 registers below) | `register_key` on every record | covered without the table | records already carry register_key and entity_id |
Not applied until the table is approved: the same list must also replace the constant, the link catalogue pickers and the Related button hosts in one change (no partial rollout).

## Registers (F2 and F3)
| Register | Seeded as register | F2 link store | F3 state model |
|---|---|---|---|
| `acceptance_tests` | seeded elsewhere | declared links: holds 0, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `acquisition` | yes | declared links: holds 3, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `as_built` | yes | declared links: holds 1, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `car_dispatcher` | yes | declared links: holds 2, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `change_control` | yes | declared links: holds 1, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `contract_boq` | yes | declared links: holds 2, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `contractors` | yes | declared links: holds 0, target of 8 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `daily_plan` | yes | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `deliverables` | yes | declared links: holds 2, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `dismantle` | yes | declared links: holds 2, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `financial_advances` | yes | declared links: holds 3, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `gecol` | yes | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `hlc` | yes | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `hse_indicators` | seeded elsewhere | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `incidents` | yes | declared links: holds 1, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `invoices` | yes | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `issues` | yes | declared links: holds 2, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `lessons_learned` | yes | declared links: holds 3, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `material_reconciliation` | seeded elsewhere | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `meetings` | yes | declared links: holds 4, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `ncr_capa` | seeded elsewhere | declared links: holds 0, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `om_tickets` | seeded elsewhere | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `permits_hse` | yes | declared links: holds 0, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `permits_hse_acq` | yes | no declared link (candidate: add links in Settings > Register links; no code) | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `permits_hse_om` | yes | no declared link (candidate: add links in Settings > Register links; no code) | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `permits_hse_te` | yes | no declared link (candidate: add links in Settings > Register links; no code) | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `procurement` | yes | declared links: holds 0, target of 12 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `procurement_hlc` | yes | no declared link (candidate: add links in Settings > Register links; no code) | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `quality` | yes | declared links: holds 1, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `readiness_handover` | yes | declared links: holds 2, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `rf_design` | yes | declared links: holds 2, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `risks` | yes | declared links: holds 2, target of 2 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `site_creation` | yes | no declared link (candidate: add links in Settings > Register links; no code) | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `site_leases` | seeded elsewhere | declared links: holds 1, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `stakeholder_directory` | seeded elsewhere | declared links: holds 0, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `tools_equipment` | yes | declared links: holds 2, target of 0 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `warehouse` | yes | declared links: holds 1, target of 3 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |
| `warranty_dlp` | yes | declared links: holds 3, target of 1 | one state column (entry, in_review, in_approval, approved, voided) shared by the engine; no per-register work |

## Summary of gaps (what still needs a decision or a build)
1. F1: the `entity_kinds` + `entity_ref` table. Held for Ahmed's own yes.
2. F2: registers listed above as "no declared link" can get links by an admin in Settings (no code); the six entity kinds read links through the related endpoint only.
3. F3: no work for the state column itself. The Lists "kind" column and editable labels/colours are a separate build, not started.

## Connections checked
Link catalogue, related endpoint, Related button hosts, column dialog, state column, data reset plan, EN/AR strings (unchanged).
