# Show-if rules for Site Master columns and site fields (EN / AR)

A System Admin can set a show-if rule on a Site Master column or on a site custom field (Settings > Site Master columns > Show-if rules).

- The rule can look at other columns of the same row (or other fields of the same site) and at the role of the person looking.
- When the rule does not hold, the value is blank in the Master views and the field is hidden in the site forms. In the register grid, a cell whose rule does not hold is blank and cannot be edited inline.
- The rule only changes what is shown. It does not protect the value: who can read, change, export or search it stays the same, and nothing is cleared or removed. A required field is always shown.
- Every change asks for a reason and is written to the audit log.
