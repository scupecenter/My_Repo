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

## Per record type, clear-the-fill, suggestion, portfolio inheritance (C5-3, migration 10501)

Migration 10501 depends on 10031 (the numbers apply in order). It adds:

- **A default per record type within a register.** A default has a scope
  (`user_record_templates.default_record_type`): one record type, or the whole
  register (NULL). The single default of 10031 becomes the register-wide default.
  One active default per person, register and scope, enforced by a partial unique
  index. `POST /record-templates/{id}/default` accepts `record_type` — omitted
  means the template's own record type, `null` means register-wide — and
  `POST /record-templates/clear-default` clears one scope. The template list marks
  each default with its scope, the form offers a scope selector, and a form whose
  type has no default of its own says the register-wide default filled it.
- **"Clear the fill".** A form filled by a default shows a clear button (setting
  `clear_fill_button`); one click removes only the values the fill set — a field
  edited since keeps the edited value — and the default itself stays set. A toast
  offers "restore the fill". The same web UI serves phones; the row wraps.
- **Alternative suggestion.** Hiding a default answers a suggested replacement for
  the same scope — same record type first, then most used (`use_count`), then
  newest; archived templates are never suggested — shown as a banner with a
  one-click "set as default", or an explicit "no alternative" message. Accepting
  goes through the normal set-default door and is audited like every switch.
- **Portfolio-level defaults.** `portfolio_record_defaults` holds one payload
  snapshot per register and record type, inherited by projects. The project form
  shows an "inherited from portfolio" badge when the portfolio level filled it, an
  override indicator when the project default covers the portfolio one, and a
  "restore the inherited default" action (clearing the project default, with a
  reason). Set, read, list and clear go through
  `/record-templates/portfolio-default(s)`; every change is audited
  (`portfolio_record_default_set`, `portfolio_record_default_cleared`).

### Inheritance order (most specific wins)

Explicit template > my default for this record type (`user_type`) > my
register-wide default (`user_register`) > the project default (`project`) > the
portfolio default for this record type, then register-wide (`portfolio`) > empty.

`GET /record-templates/resolved-default?register_key=&record_type=` answers the
whole chain plus the resolved first entry, so the form applies the first level its
settings allow and can name the level it used. `POST /record-templates/applied`
reports an applied fill: it counts the template's use (the suggestion ranking) and
audits the source level (`field_default_applied`).

### Who may set what

- My defaults (any scope): only me. Another person's template answers 404.
- The project default and the portfolio default: a System Admin, or an all-regions
  delegate of settings edit, with a reason. Until project and portfolio entities
  exist, that right is the portfolio-manager right; both levels are keyed by
  register (the portfolio level also by record type) and gain their entity key when
  the PMO tables land, without changing the chain.

### Settings

The `ui.features` section `field_defaults` (Settings > Screens > Interface) is
complete in the seed and the validation: `enabled` (on by default, from 10031)
plus `per_record_type`, `clear_fill_button`, `suggest_alternative`,
`portfolio_inheritance` and `audit_applied` — each present even while inactive and
off by default. Off stops the behaviour, never the saved defaults.
