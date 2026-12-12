# PMO register templates (C3-8, contract 0.15.10423)

A PMO register template is a named set of starter rows for one register. Applying a template
creates one record per row through the register's normal create path, so every right, field rule
and value check of a hand-made record applies to every starter row. A row that fails is reported
with its reason and the rest still land; a second apply of the same template rejects the rows
that already exist instead of duplicating them.

## Shipped defaults

- **Risks** — "Standard risk starter" (default, enabled for every PMO type), 4 rows:
  RISK-001 late steel delivery (P3/I4, Mitigate), RISK-002 delayed power connection (P2/I5,
  Mitigate), RISK-003 fiber cut during civil works (P3/I3, Avoid), RISK-004 missing permits
  (P2/I4, Transfer). Target dates 2026-02-15, 2026-03-01, 2026-01-31, 2026-02-01.
- **Lessons learned** — "Standard lessons starter" (default, enabled for every PMO type), 3 rows:
  confirm the steel delivery a week before erection, mark fiber routes before civil works,
  submit the power request with the handover pack.

No seeds ship for benefits, contracts or decisions: those registers do not exist yet, so their
fields cannot be validated. An admin creates their templates from the same screen the moment
they land.

## Using a template

On a register page, the **Create from template** button (next to New) opens a dialog that shows
the current PMO type, the template picker (the default pre-selected), and a preview table of the
selected template's rows. A site-scoped register asks for the site first. **Create rows** writes
the rows; a full success closes the dialog with a toast, a partial success stays open and lists
the rejected rows.

## Managing templates (System Admin)

Settings → Registers → **PMO register templates**: pick a register, then create or edit a
template (English and Arabic names, record type, the PMO types it is enabled for — empty means
all types — and 1–20 starter rows with plain field values). The default of a register is the
organisation template for that register: one per register, set by an admin. A shipped template
can be edited but never hidden; the default cannot be hidden until another default is picked.
Every change needs a reason and is written to the audit log (`pmo_template_save`,
`pmo_template_update`, `pmo_template_default_set`, `pmo_template_archive`).

## PMO types

The current type is read from the global setting `pmo.type` (PMO-13), default `controlling`.
A template whose types do not include the current type is listed as disabled and cannot be
applied. Personal record templates and project field defaults still apply when a template row
is created: a template row is a starter record, and the personal/project defaults still fill a
new form.

## API

- `GET /pmo-register-templates?register_key=risks` — the list with `current_pmo_type` and
  `enabled_for_current_type` per template.
- `POST /pmo-register-templates` — create (admin, `fields.edit`, reason required).
- `PATCH /pmo-register-templates/{id}` — edit (admin, If-Match version).
- `POST /pmo-register-templates/{id}/default` — set the default (admin, reason required).
- `POST /pmo-register-templates/{id}/archive` — hide (admin, reason required; refuses shipped
  templates and the default).
- `POST /pmo-register-templates/{id}/apply` — create the starter rows (needs `create` on the
  register's module; 201 with `{created, rejected, created_ids, rejected_rows, bulk_action_id}`).

One apply is one row in `register_bulk_operations` (kind `template_apply`), so the whole apply
is one auditable unit. Migration 10423.
