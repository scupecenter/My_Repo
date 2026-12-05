# Forms: conditional fields, step-by-step mode, rich note (N-084)

- Show-if: a register column can carry a rule `{field, op, value}` (`op`: eq, ne, in, filled, empty). The register form shows the column only while the rule holds. A column whose controlling column is itself hidden counts it as empty, so chains work. A hidden column is not asked for (not required) and its value is not sent. The server does not refuse a value for a hidden column: this is a screen rule, like the default value.
- Set in Settings > Register columns, column "Show if" (the eye button). `PUT /registers/{key}/fields/{code}/show-if`, System Admin or delegate of `fields.edit`, reason, audited. The tested column must be another active column of the register; two columns cannot show on each other (422 `loop`).
- Step by step: a switch at the top of a form with more than one section shows one section at a time with Back and Next. It is a choice of the open form; nothing is stored.
- Rich note: the text columns `remark`, `remarks`, `note`, `notes` get a bar for bold, italic and bullets. The value stays plain text (`**bold**`, `*italic*`, `- item`); it is shown without any HTML.
- Migration 0864 (`register_fields.show_if`, `admin_reg_field_show_if_set`, in-place patch of `rcol_json`).
- Tests: `lib/formLogic.test.tsx` (web), `register-columns.test.ts` "show-if rule of a column" (API, CI only).

## Required-if and default-from (0970, N-084 part 2)
- A register column can also carry `required_if` (same `{field, op, value}` rule as show-if) and `default_from` (`{field}`). Set in Settings > Register columns, column "Required / default" (the checklist button). `PUT /registers/{key}/fields/{code}/logic`, System Admin or delegate of `fields.edit`, reason, audited. Both are empty on every column until an admin sets them.
- Required-if: the column is required while the rule holds, unless its own show-if rule hides it. The form shows the usual required mark and error; the database refuses a save or an upload row that breaks it (422 `required_if`, path `/data/<code>`), so the form and the template upload meet one rule.
- Default-from: a new record takes the value of the other column when this one is empty. The form fills it when the other column changes, until the person types in it; the database applies the same rule on create, so an upload gets it too. It is not applied to edits of existing records.
- Enforced by the trigger `register_records_logic` on the merged data of the record; a save that does not change the data is not checked. The tested column must be another active column of the register; two columns cannot take their default from each other (422 `loop`).
- Migration 0970 (`register_fields.required_if`, `default_from`, `reg_rule_holds`, `admin_reg_field_logic_set`, `reg_logic_apply`, in-place patch of `rcol_json`). Tests: `lib/formLogicRules.test.ts` (web), `register-columns.test.ts` "required-if and default-from" (API, CI only).

## Field rules: range, pattern, unique (0971, E8)
- A register column can carry `rules` `{min, max, pattern, unique}`. Set in Settings > Register columns (the sliders button in the "Required / default" column). `PUT /registers/{key}/fields/{code}/rules`, System Admin or delegate of `fields.edit`, reason, audited. Empty until set. Required is the column's own required flag (and `required_if`, 0970).
- While typing: the form shows the range and pattern breach at once, and asks the register list (`field` and `value` query, same visibility as the list) whether another record has the value (unique). The database checks all records.
- Same rule on server and upload: the trigger `register_records_rules` refuses a save or an upload row (422 `out_of_range`, `pattern`, `not_unique`, path `/data/<code>`). A value is checked when present and changed; unique ignores voided records and other versions of the same record.
- Migration 0971 (`register_fields.rules`, `admin_reg_field_rules_set`, `reg_rules_apply`, patch of `rcol_json`). Tests: `lib/fieldRules.test.ts`, `register-columns.test.ts` "field rules" (CI only).

