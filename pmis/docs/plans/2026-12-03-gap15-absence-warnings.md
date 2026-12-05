# Plan: gap 15, absence warnings

Spec: `docs/specs/gap15-absence-warnings.md`. Migration 4131, contract 0.15.4131.

1. Migration (db/sql mirror, byte identical): switches, `absence_cover`, in-place patches.
2. API: workload view reads `absence_cover` when the capacity switch is on.
3. Contract: `UiAbsenceWarnings`, workload and daily plan row fields; schema.d.ts regenerated.
4. Web: three switches in Settings > Interface, chip on the workload table, note in the daily plan row dialog, EN and AR.
5. Docs, Arabic fragment, relations-map row.
