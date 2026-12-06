## 2026-11-29: roll-up values as a list column (LH-7 follow-up, migration 1198)
### إضافة
- عمود قائمة لكل تجميع مخزن: يظهر في قائمة السجل (مخفي افتراضيا، يُفعَّل من قائمة العرض)، ويمكن الترتيب به والتصفية عليه وتصديره. لا يظهر إلا لمن يحق له رؤية سجل المصدر لكل المناطق.
- Roll-up list column: every stored roll-up is a column of its host register's list (hidden by default, switched on from the Display menu). It can be sorted, filtered and exported. Shown only to people who hold the view right of the source register for all regions; a withheld roll-up is not offered as a column, a sort or a filter field.
- `rollup_value_of(code, entity)` and `rollup_columns_for(register)` (read-only definer functions, same withheld rule as `rollup_values_for`).
- `GET /registers/{key}/records?sort=rollup:<code>` (`-` descending, hosts with no value last, offset cursor); `RegisterDefinition.rollups`; filter field `rollup:<code>` (number for count, sum, percent done; text for min, max, latest); view export column `rollup:<code>`.
### تعديل
- Contract 0.15.1198, additive. No permission or security rule changes.
