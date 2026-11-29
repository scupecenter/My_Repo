## 2026-11-29: stored derive values as a list column (LH-14 follow-up, migration 1199)
### إضافة
- عمود قائمة لكل قاعدة اشتقاق بوضع "تخزين": يظهر في قائمة السجل (مخفي افتراضيا)، ويمكن الترتيب به والتصفية عليه وتصديره. قواعد وضع "عرض" لا تتغير ولا تصبح أعمدة.
- Derive list column: a derive rule in mode `store` is a column of its target register's list (hidden by default). It can be sorted, filtered and exported. Rules in mode `show` are unchanged and are not columns.
- `derive_value_of(rule_key, entity)` and `derive_columns_for(register)` (read-only definer functions; the same read rule as `derive_values`: the caller must be able to read the target record).
- `GET /registers/{key}/records?sort=derive:<code>` (`-` descending, records with no value last, offset cursor); `RegisterDefinition.derived_columns`; filter field `derive:<code>` (text); view export column `derive:<code>`.
### تعديل
- Contract 0.15.1199, additive. No permission or security rule changes.
