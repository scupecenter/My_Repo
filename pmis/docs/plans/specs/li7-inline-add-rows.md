# Inline add row at the foot of an admin table (LI-7)

Status: built. No migration, no setting, no right change.

## What already exists
`FormDialog` New dialogs on Departments and As-Built items, the create calls behind them, and the mandatory reason (min 3 characters) the contract asks for. The register grid foot add row is #1076, and key C and the row hover bar are #1185. Key C looks for `[data-row-add]` on the screen.

## The gap
Departments and As-Built items had only a New button and a dialog. Key C could not reach an add row there.

## What this adds
- `components/InlineAddRow.tsx`: one table row marked `data-row-add`, the fields of the create form in its cells, then a reason field and an Add button. Enter sends. It shows the reason error and the server error under the row. It clears after a successful create.
- Departments (`dept-add-row`): code, name EN, name AR. Same create call, same code rule (2 to 20 letters, digits, underscore), same toast as the dialog.
- As-Built items (`asb-add-row`): code, section, name EN, name AR, unit, Warehouse code. Same create call as the dialog. Shown to admins only, like the New button.
- The New button and its dialog stay.

## Where it applies
Every admin table that had only a New dialog and a flat create call: Departments, As-Built items. Tables that already add in place stay as they are: the Settings calendar holidays (add form above the table), Lists, Workflow studio lists, the register grid (#1076). Rows that need a picker or more than a flat form (users, roles, groups, sites, companies, warehouse items) keep the dialog; an add row there would drop a rule the dialog enforces.

## Tests
`pages/inlineAddRows.test.tsx`: Departments marker and reason rule, add and clear, bad code, As-Built Enter to add. The existing Departments and As-Built dialog tests still pass.
