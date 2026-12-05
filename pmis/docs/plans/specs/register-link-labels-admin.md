# Settings > Register links: label fields and record type (migration 4332, contract 0.15.4332)

Status: built in this PR. Additive. No new table, no new column (`target_record_type` and `label_fields` exist since 0408/0409), no new settings key, no permission key.

Links review, gap 35.

## Why
The catalogue save of 0713 set only register, field, target, enforce, same_site and enabled: a link's `target_record_type` and `label_fields` kept their defaults (any type; `code` and `name`). A target register without those two data keys showed blank labels in the picker, and a link that should point at one record type only (a booking, an advance) could not say so on the screen.

## What
- Settings > Register links shows the label fields of every link and edits, per link and in the same dialog, the **record type** (a record type of the target register, or "any") and the **label fields** (one to six, comma separated). The add dialog offers both for a new link.
- The label-fields syntax is the one of 0409, checked against the target register: `a|b` uses the first alternate that is not empty, `field>key` reads a key of the record that field points to, `@party` is the company; a plain token (and the field of `field>key`) must be a field of the target register. The database decides, as for every rule of this screen.
- Both changes bump the link's rev (the ETag of the list) and land in the same audit row as every other change of the screen, with before and after.
- A change is validated when it changes: the seeded lists pass through a save untouched even where a seed predates the syntax check. The register, field and target of an existing link still never change; a link is still switched off, never removed; `target_state` stays read only.

## How
- Migration 4332: `register_link_label_fields_ok(target, label_fields)` (read-only helper); `register_link_catalogue()` answers `label_fields`; `admin_register_link_catalogue_save` accepts and validates `target_record_type` and `label_fields` on new and existing links. The two functions of 0713 are this feature's own and are replaced whole. Definer ownership, EXECUTE to pmis_definer and pmis_app by convention.
- API: the PUT body schema gains the two optional fields (`target_record_type` nullable, `label_fields` 1-6 strings); `.strip()` keeps refusing anything else.
- Contract 0.15.4332: `RegisterLinkEntry` gains `label_fields`, `target_record_type` is writable; Versions-list line. `schema.d.ts` regenerated (additive).
- Web: `RegisterLinksPanel` label column, "Labels" dialog per row, record-type and label inputs on the add dialog; EN + AR keys; mocks follow the door.

## Not covered (named, not hidden)
| Case | Why |
|---|---|
| Editing `target_state` | stays read only by design (the picker and the entry check read it; widening what can be picked is a separate decision). |
| Editing `data_in` / `data_not_like` filters of a link | the same screen can grow to them later; they need their own careful editor (jsonb), not a text box. |
| The second key of `field>key` | it names a data key of the record the field points to, which the declaration does not know statically; only the first part is validated. |

## Load and safety
Same shape as 0713: one list, one save, whole-list validation before any write. Rollback: the previous two function definitions (0713) restore the old save; stored values keep working for the picker and the checks.

## Tests
API `register-link-labels-admin.test.ts` (pure: mirror byte-identity, the doors, the validation, the gate; no database in this environment, SQL/API not run here). Web `RegisterLinksPanel.test.tsx` (edit labels, add-dialog fields, the 0713 flows) — run here, green.
