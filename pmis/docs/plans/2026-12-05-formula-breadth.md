# Formula breadth — strings/dates, cross-register inputs, chaining (I-6) — plan

Date: 2026-12-05. Migration: 4244. Review: registers best-practice review §5.7 item 7 / §6.5 I-6.
Status: built (this PR). Nothing local.

## Decision

The 0954 engine was numeric-only, same-register, no chaining. Monday/Notion/Airtable/
Asana formulas cover strings and dates; Notion/Airtable also read across links. The engine
is extended in place, keeping every 0954 tree valid and computing the same value:

- **New node kinds** (`rcol_check_expr2` / `reg_expr_eval2`, typed jsonb result):
  strings `concat/upper/lower/trim/left/right/substr/length`; dates `date_add/date_diff/
  year/month/day/today`; cross-register `{"link": {"field", "source"}}` (through a declared
  `register_links` field; the linked record must be readable by the caller's regions, a
  missing link gives no result); chaining — `{"field": code}` may name another computed
  field of the same register.
- **Validation split.** `rcol_check_formula()` is patched in place (0954 pattern): a tree
  that uses only the old constructs goes through the old `rcol_check_expr()` exactly as
  before (same errors); a tree that uses a new op, a link node, a computed field or a
  non-number field goes through `rcol_check_expr2()`. Limits stay depth ≤ 6 / 40 nodes.
- **Evaluation.** `reg_computed_apply()` is patched in place (0954 pattern): after its
  numeric loop it calls `reg_computed_apply2()`, which evaluates text/date computed fields
  and chained numeric fields in dependency order (up to 6 passes). A cycle evaluates to
  no result, never a loop. No new trigger, no table, no grant change.
- **Anchors.** Both in-place patches anchor on text that survives other patches of the
  same function (`RETURN NEW;` + `END` for the apply; the 0954 expr branch for the
  check), so 4241 and 4244 merge in either order.

## Known limitations

- The formula door does not check that a tree's result type matches the target computed
  field's type (a text result stored in a number field is the caller's mistake to avoid);
  the evaluator stores the typed result as-is.
- A `link` node reads the linked record's current value at save time; it does not
  re-evaluate when the linked record changes (same as the derive read path — the value
  refreshes on the next save of this record).
- No aggregation across links in a formula (count/sum over linked records stays a derive
  rollup, I-2 / 4149); a formula reads one linked record's field.
