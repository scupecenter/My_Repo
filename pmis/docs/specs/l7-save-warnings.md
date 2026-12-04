# L7: early conflict warning before save

Read only. Migration 0858 (mirror `db/sql/858_save_warnings.sql`), contract 0.15.858.
Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Read only. Migration 1626 (mirror `db/sql/1626_save_warnings.sql`), contract 0.15.1626.

- What: `register_save_warnings(register, site, data)` and `GET /registers/{key}/save-warnings`. The Procurement and Dismantle record form shows a warning box while the draft is typed. It never blocks a save.
- Warnings: `team_scope` (reuses `team_scope_problem`, the rule the save enforces later), `no_contract` (reuses `party_contract_for`, the rule behind the contract check at submit), `permit_expired` (reuses `permit_valid_on`; the site has an approved permit type with an expiry that ended and none valid today).
- Not the same as #630: that is a weekly alert on approved rows whose linked target is still open. This one runs before save on a draft.
- Rights: needs the register view; the permit warning follows the permits register region view. SECURITY DEFINER only because the rule helpers are definer only. No table, grant, role or permission change.
- Excluded: other registers (no rule exists to reuse), blocking the save (the existing triggers already block), scope-of-site exceptions (`site_scope_exceptions`), a setting to switch warnings off (they only show facts the save or the gates already use).
Read only. Migration 1626 (mirror `db/sql/1626_save_warnings.sql`), contract 0.15.1626.
