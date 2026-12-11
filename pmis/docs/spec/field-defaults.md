# Per-user field defaults E11 and per-project defaults for PMO registers (M5-3)

## What ships (migration 10031)

- A person can mark one of their own record templates as the **default** for a
  register (`user_record_templates.is_default`). One active default per person and
  register, enforced by a partial unique index. The default is set and cleared
  through `record_tpl_set_default` / `record_tpl_clear_default`; every switch is
  audited (`field_default_set`, `field_default_cleared`), not only the first set.
- **Hiding a template revokes its default**, audited as `field_default_cleared`.
  Asking for a default on someone else's template answers **404, not 403**.
- The default **fills a new form only**: the fill touches only fields that are
  still empty, never overwrites what the person already typed, and an explicit
  template always wins over the default. Values for fields the register no longer
  has are ignored (logged, silently). Missing fields stay empty.
- The `ui.features` setting gains the section `field_defaults` {`enabled`, on by
  default} (Settings > Screens > Interface). Off stops the automatic fill for
  everyone; the saved defaults stay saved.

## Fill precedence

Explicit template > personal default > project default > empty.

## Project-level defaults (P5-2)

One **program-level default per register** (`project_record_defaults`), set by a
System Admin (or an all-regions delegate of settings edit) from a template's
values, stored as a **payload snapshot** — not a reference to a personal template,
so hiding the template later never breaks the project default. Set, read and
cleared through `admin_set_project_record_default` /
`admin_clear_project_record_default` / `project_record_default_json`, audited
(`project_record_default_set`, `project_record_default_cleared`).

**Decision (rule 3):** there is no project entity on main yet — no `projects` or
`portfolio` table, and "Project Status" is program-wide weighted progress, not an
entity — so the default cannot be keyed to a project. It is keyed by `register_key`
alone (one default per register for the whole program). This covers the PMO
registers named in the item (risk / benefit / contract) and any future register.
**Per-project scoping by `project_id` is the named follow-up when the PMO projects
table lands**; the table then gains the project key and the fill reads the
project's default first.

Spec migration 0949 was renumbered to 10031 (wave-0 migration block 10030–10039,
collision guard, Dec 2026).
