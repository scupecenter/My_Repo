# L2: suggested links on save

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Read only. Migration 1625 (mirror `db/sql/1625_link_suggest.sql`), contract 0.15.1625.

- What: `register_link_suggest(register, field, site, hint)` and `GET /registers/{key}/link-suggest/{field}`. The record form shows up to 3 proposals while the link is empty; one click fills the field.
- Mechanism reused: `register_link_options` (candidates, rights, state, type, same-site rule) and the exact-text-first matching order of the duplicate rules; `RecordLinkSelect` (the one generic picker).
- Ranking: exact label equals the number typed in the record, label contains it, same site, most recent.
- Rights: SECURITY INVOKER, needs the view of both registers; no grant, role or permission change; no new table.
- Excluded: auto-saving a suggestion (a person always confirms), fuzzy or trigram matching (needs an extension, so not added), hand-coded pickers (optical_fiber, supplier select) that have their own rules.
