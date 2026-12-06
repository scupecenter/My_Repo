# Budget categories (DB-F6)

- Migration 1056: list `BudgetCategory` (Labor, Materials, Equipment, Services), editable in Settings > Lists (add, edit, disable). `admin_set_finance_budgets` is patched by its stored text to take an optional `category` per line; it must be a value of the list. A disabled value stays valid on a line that already has it, and is not offered for new lines.
- Settings > Finance hub budgets: a category picker on each line.
- `GET /finance-hub/budget`: each line has `category`; the report has `by_category` (planned, actual, paid per category; lines with none are grouped under an empty code).
- Finance hub: category chip on the line and a "By category" table.
- Same reader and admin rules as the budgets setting. No permission change. Contract 0.15.1061. SQL runs in CI only.
