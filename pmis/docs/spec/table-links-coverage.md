# Table links: full link coverage (F13)

Migration 4128 extends the register-link coverage (0409 and followers) to the 8 table links declared by 1088/1089
(`register_table_links`). Behaviour changes only where a table link is named; register links are untouched.

## Reports

- `register_link_orphans()`: per declared link (register or table), current non-voided rows holding a value that no
  existing target matches. Table-link targets: `clusters.id`, `company_contacts.id`, `document_slots.id`,
  `task_definitions.code`, `phase_gate_rules.link_code`.
- `register_link_conflicts()`: current approved rows whose linked target exists but is no longer active
  (company_contact, task_definition, phase_gate). Clusters and document slots have no lifecycle: conflict count 0.
- Both stay definer-only reads; the target label shown for a table link is its view register when the source has one
  (`table_link_view_register`), otherwise the source key.

## Alerts

`link_empty` (and the parameter validation of `link_empty` / `link_conflict`) can name a table link: the catalogue
read by `alert_rules_run` and `alert_rule_params_errs` is the union of `register_links` and `register_table_links`.
`link_conflict` inherits the union through `register_link_conflicts()`.

## Related panel

`record_related()` lists the table links whose source maps to a view register (today company_contact -> contractors)
through the definer door `register_table_link_pairs()`. The stored value is the source row id; a register record
matches only where the id spaces coincide.

## Enforce (opt-in per link)

`register_table_links.enforce` (default false). While a record is in entry and an enforced table-link value changed,
`register_link_rules()` validates existence and, where the source has one, activity; region visibility for cluster
and document_slot; same_site for document_slot. Turn on per link in Settings after the orphan report, as for
register links. Existing rows keep enforce = false: nothing old is refused.

## Link triggers

A link trigger can name a table link whose target is a register (`table_link_view_register <> ''`). The
`link_triggers` foreign key is replaced by the BEFORE guard trigger `link_triggers_link_check` over the unioned
catalogue; the json/save/preview/run paths read the same catalogue. Triggers stay opt-in (`enabled = false`) and
propose-only. Deleting a link row no longer cascades; a trigger over a removed link matches nothing at run time.
