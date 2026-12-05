# Formula breadth (I-6), migration 4219

Main has the 0954 expression engine: number-only operations over typed-in number columns of the same register. #1489 (XL-6 e1) only back-fills rows when a formula changes; it adds no breadth.

This adds, without a new table:
- Typed values (number, text, date, test) and operations: abs, days_between, date_part (year, month, day, dow), len, add_days, concat, lower, eq ne gt ge lt le (with `as`), and, or, not, if.
- Chaining: a computed column may read another computed column of the register. A save refuses a loop (`cycle`) and a chain deeper than 5 (`too_deep`); rows are computed in the order of depth.
- The result of a computed column stays a number. Cross-register inputs stay out (I-2 lookup/rollup).

reg_expr_eval and rcol_check_expr keep their names and signatures, so the trigger, 0954 and #1489's back-fill (which calls reg_expr_eval and re-fires the trigger on each row) compose. reg_computed_apply and admin_reg_field_save_core are patched in place with each step checked.
Tested on PG16: if over dates, chain of 3, order independent of column name, cycle refused, four type errors refused, rerun safe.
