# FT2-10 Form builder

Status: built (migration 8610, mirror `db/sql/8610_form_builder.sql`, contract 0.15.8610).

## Design note
The register framework already owns the columns, sections and order of every form (`register_fields`, `register_sections`, Settings > Register columns, custom registers). A second form tool would duplicate it. The builder is the missing layer on top of the same rows: how one field looks and behaves on the form. Jira and Monday call this field help text, field width and conditional logic (show when, required when).

## What was built
- `register_fields` gains `help_en`, `help_ar` (300 characters), `form_width` (`full`, `half`, or null for the screen default), `show_when` and `required_when` (up to five conditions each; all must hold). A condition is a column of the same register, an operator (`eq`, `ne`, `in`, `filled`, `empty`) and a value.
- Door `admin_reg_form_save(register, rules, reason)`: System Admin or a delegate of `fields.edit`, as the other column doors. One call saves many columns; each is checked (the columns it reads exist and are active, never itself, no loop between show rules, a required or system-filled column is never hidden, shape and sizes). Changed columns get a new version; one audit row holds the before and after. A stale column version answers 412.
- API: `PUT /registers/{key}/form`. `GET /registers` and the columns screen carry the five properties. The submit of a record refuses a column that is required under its conditions and still empty (422, path `/data/<code>`); a column the form hides is not asked for.
- Web: Settings > Register columns > Form tab. A column list by section with chips, an editor (help EN and AR, width, show when, required when with the column's own list values), a live preview (desktop or phone width) with a "try a case" row to see the form change, and one save with a reason. The register form shows the help line, the width, hides and marks the columns the same way and checks them before Submit. The form grid is one column on a phone and two from the small breakpoint up.
- EN and AR text, mocks, tests (API, web), customer doc.

## Rules kept
- Reuse: no new table; the columns, sections and order stay in the Columns tab; custom registers get the builder for free.
- No permission, grant or security change. No record is changed by a design save.
- A required column is always shown (use "required when" on another column). Hidden values are not sent.
- Draft saves are not blocked by "required when"; the submit is (the same rule as a required column).

## Not in this item
- A public or shared form link (a public endpoint stays held for the owner).
- Validation by value ranges or formulas (the column types and formula columns cover them).

## Tests
- API (`test/register-columns.test.ts`, "form builder"): access, reason, every refusal, save, serve, audit, 412, submit gate and hidden column.
- Web (`pages/settings/RegisterFormBuilder.test.tsx`, `lib/formRules.test.ts`): the builder flow with preview and save, the register form following the design, the rule itself.
