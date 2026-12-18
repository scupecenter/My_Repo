# feat(registers): shared record templates managed by an administrator (ENG-9b, 1457, 0.15.1457)

Status: BUILT locally, draft PR. Product: PMIS.
Status: BUILT locally, draft PR. Product: Sham PMIS.

What it adds
- Table `shared_record_templates` (register, name, optional record type, plain values up to 20 KB, active flag, saved by). RLS: a row is readable only by a person who can read that register (`sv_module_ok('register-<key>', actor)`: System Admin, or the view right of the register's module), written only by the two routines.
- Routines `shared_tpl_list`, `shared_tpl_save`, `shared_tpl_archive`. Save and archive use the existing admin.settings check for all regions (`calc_require_admin`), a reason of 3 characters, one audit row each.
- `ui.features` section `shared_templates` (`enabled`, off by default). While off, the list is empty.
- API: GET and POST `/record-templates/shared`, POST `/record-templates/shared/{id}/archive`. Web: shared group in Start from on a new record; on an existing record an administrator can save as shared and hide, each with a reason. EN/AR with hints.

Choices
- Grants: pmis_app gets SELECT on the table and EXECUTE on exactly the three routines. Nothing else.
- A template only fills the form; the normal create still checks every right and rule, so using one widens nothing. The read check is the module view right, the same one the register screen needs.
- Names are unique per register among the active ones; at most 50 active per register. Hidden, never deleted.
- Personal templates (0741) are unchanged.
