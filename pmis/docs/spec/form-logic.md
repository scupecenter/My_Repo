# Forms: conditional fields, step-by-step mode, rich note (N-084)

- Show-if: a register column can carry a rule `{field, op, value}` (`op`: eq, ne, in, filled, empty). The register form shows the column only while the rule holds. A column whose controlling column is itself hidden counts it as empty, so chains work. A hidden column is not asked for (not required) and its value is not sent. The server does not refuse a value for a hidden column: this is a screen rule, like the default value.
- Set in Settings > Register columns, column "Show if" (the eye button). `PUT /registers/{key}/fields/{code}/show-if`, System Admin or delegate of `fields.edit`, reason, audited. The tested column must be another active column of the register; two columns cannot show on each other (422 `loop`).
- Step by step: a switch at the top of a form with more than one section shows one section at a time with Back and Next. It is a choice of the open form; nothing is stored.
- Rich note: the text columns `remark`, `remarks`, `note`, `notes` get a bar for bold, italic and bullets. The value stays plain text (`**bold**`, `*italic*`, `- item`); it is shown without any HTML.
- Migration 0864 (`register_fields.show_if`, `admin_reg_field_show_if_set`, in-place patch of `rcol_json`).
- Tests: `lib/formLogic.test.tsx` (web), `register-columns.test.ts` "show-if rule of a column" (API, CI only).
