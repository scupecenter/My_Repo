# L2: suggested links on save

Read only. Migration 1774 (mirror `db/sql/1774_link_suggest.sql`), contract 0.15.1774.
Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Read only. Migration 1625 (mirror `db/sql/1625_link_suggest.sql`), contract 0.15.1625.

- What: `register_link_suggest(register, field, site, hint)` and `GET /registers/{key}/link-suggest/{field}`. The record form shows up to 3 proposals while the link is empty; one click fills the field.
- Mechanism reused: `register_link_options` (candidates, rights, state, type, same-site rule) and the exact-text-first matching order of the duplicate rules; `RecordLinkSelect` (the one generic picker).
- Ranking: exact label equals the number typed in the record, label contains it, same site, most recent.
- Rights: SECURITY INVOKER, needs the view of both registers; no grant, role or permission change; no new table.
- Excluded: auto-saving a suggestion (a person always confirms), fuzzy or trigram matching (needs an extension, so not added), hand-coded pickers (hlc, supplier select) that have their own rules.
