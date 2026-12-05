# F13: table links join the link coverage (orphans, conflicts, alerts, enforce, triggers)

Date: 2026-12-05. Owner: Registers agent. Status: ready PR; auditor verifies.

## Why

Row F13 of the joint review (area 4, triggers): the 8 table links seeded by 1088/1089
(`register_table_links`: cluster, company_contact, document_slot, task_definition, phase_gate) were second-class
next to the register links (0409). No orphan or conflict report counted them, the `link_empty` alert could not name
one, the Related panel never listed one, `enforce` did not exist for them, and the `link_triggers` foreign key made
it impossible to declare a trigger over one. This change extends the same coverage to the table links with the same
queries over a unioned catalogue.

## What

- New migration `4128_table_links_coverage` (byte-identical mirror `db/sql/4128_table_links_coverage.sql`):
  - `register_link_orphans()` / `register_link_conflicts()`: union the table links. The existence/activity target is
    the fixed source (cluster -> `clusters.id`, company_contact -> `company_contacts.id`, document_slot ->
    `document_slots.id`, task_definition -> `task_definitions.code`, phase_gate -> `phase_gate_rules.link_code`). A
    table-link conflict is a linked source row that exists but is no longer active (clusters and document slots have
    no lifecycle: conflict count 0). Both reports stay definer-only.
  - The `link_empty` alert branch (1083, patched in place inside `alert_rules_run`) and the link_empty/link_conflict
    parameter validation (`alert_rule_params_errs`, patched in place) read the unioned catalogue, so a table link can
    be named in those rules. The `link_conflict` branch reads `register_link_conflicts()` and inherits the union.
  - `record_related()`: the declared-link list also unions the new definer door `register_table_link_pairs()` (table
    links whose source maps to a view register, today company_contact -> contractors). Mechanism only: the stored
    value is the source row id, so a matching register record is found only where the id spaces coincide.
  - Enforce: `register_table_links` gains `enforce boolean NOT NULL DEFAULT false` (additive).
    `register_link_rules()` additionally validates the enforced table links of a record while it is in entry and the
    value changed (existence and, where the source has one, activity; region visibility for cluster and
    document_slot; same_site for document_slot). Every existing row keeps `enforce = false`, so no old row is
    refused - switch on per link after the orphan report, as for register links.
  - Link triggers: the FK of `link_triggers(register_key, field_code) -> register_links` is replaced by a BEFORE
    trigger (`link_triggers_link_check`) that admits the unioned catalogue restricted to table links whose target is
    a register (`table_link_view_register <> ''`), and the json/save/preview/run paths read the same unioned
    catalogue (register columns in register_links order, so the %ROWTYPE assignments keep working). A table link such
    as rf_design.site_owner_contact_id (view register contractors) can now carry a trigger. Link triggers stay opt-in
    (`enabled = false`) and propose-only.
  - `register_links_of()` reports the real `enforce` flag of a table link (was a hardcoded false).
  - Owner and grants re-asserted (0155 convention); nothing widened; audit row written.
- New test `apps/api/test/table-links-coverage.test.ts`: the enforce column defaults off; the pairs door lists
  rf_design.site_owner_contact_id -> contractors; the orphan report counts a dangling table-link id; the conflict
  report lists the table links; enforce on refuses a bogus cluster id and admits a real one; a link trigger over a
  register-targeted table link inserts while an undeclared pair is refused; record_related runs over the unioned
  list.

## Caveats (design)

- record_related / link-trigger extension is mechanism-only for table links: the stored value is the source row id,
  not a register entity_id, so a match needs coinciding id spaces (contractors contact id vs contractors record id).
- Dropping the FK loses ON DELETE CASCADE: a trigger over a removed link row simply matches nothing at run time.
- No API, web, openapi, or i18n change: all coverage is in SQL.

## Gates

Parse-gate (plpgsql anchors verified byte-exact against 1083/1477/408), marker grep zero on added lines, mirror
byte-check, empty-blob guard, no `version:` or CHANGELOG touch. API tests run in CI (no local postgres).
