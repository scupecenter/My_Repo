# Formula breadth (I-6), migration 4219

Main has the 0954 expression engine: number-only operations over typed-in number columns of the same register. #1489 (XL-6 e1) only back-fills rows when a formula changes; it adds no breadth.

This adds, without a new table:
- Typed values (number, text, date, test) and operations: abs, days_between, date_part (year, month, day, dow), len, add_days, concat, lower, eq ne gt ge lt le (with `as`), and, or, not, if.
- Chaining: a computed column may read another computed column of the register. A save refuses a loop (`cycle`) and a chain deeper than 5 (`too_deep`); rows are computed in the order of depth.
- The result of a computed column stays a number.
- Ported from #3133 (its 4244 migration is not needed on top of this one; no duplicate functions): upper, trim, left, right, substr, today(), year, month, day; and link parts `{"link": {"field": <link field of this register>, "source": <field of the linked register>}}`, typed from the linked register. A link part reads the linked record the caller's regions may read (`app_region_read`), when the record is saved; no link, no record or an empty value gives no result. The trigger passes the register (`reg_expr_eval(expr, data, register)`; the two-argument forms stay, with no register, so a link gives no result there). `rcol_expr_type` takes arity 3 for substr, 2 for left and right, 0 for today, 1 for year, month, day, upper, trim.
- The loop check follows links across registers (`rcol_expr_refs`, `rcol_formula_refs`): a column that reads itself through a linked register's computed column is refused (`cycle`); the chain across registers is at most 5 deep. The definer gets SELECT on register_records, register_links and register_fields for the link read; no other grant, no table.
- Web editor: `upper(t)`, `trim(t)`, `left(t, n)`, `right(t, n)`, `substr(t, from, count)`, `today()` and `link(link_field, source_field)` (the linked register's columns come from the link catalogue).
- Aliases accepted (same engine, no second function): length = len, date_add = add_days, date_diff(a, b) = a minus b in days (days_between(from, to) is to minus from).
- Not ported: the second evaluator, the extra 6-pass apply and the text or date result columns of #3133 (the result of a computed column stays a number here).

reg_expr_eval and rcol_check_expr keep their names and signatures, so the trigger, 0954 and #1489's back-fill (which calls reg_expr_eval and re-fires the trigger on each row) compose. reg_computed_apply and admin_reg_field_save_core are patched in place with each step checked.
Tested on PG16: if over dates, chain of 3, order independent of column name, cycle refused, four type errors refused, rerun safe.
