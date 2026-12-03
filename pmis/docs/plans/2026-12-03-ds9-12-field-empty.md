# Plan: Field primitive, Settings rollout and empty states (DS-9, DS-12, LI-5)

1. `components/ui/Field.tsx`: label above, then control, hint and error; label tied to the control (`htmlFor`, `aria-describedby`, `aria-invalid`); logical spacing only so Arabic aligns from the right. Test `field.test.tsx`.
2. Settings rollout by AST codemod: labels with text plus one input, textarea or select on the Settings screens use `Field`; test ids unchanged. Option rows that wrap a checkbox or Switch are left alone.
3. The existing `EmptyState` replaces the grey none line in 4 lists (workflow conditions, Data quality checks, Archive cards, Data reset batches).
4. Stacked on #924. No API, migration or permission change.
