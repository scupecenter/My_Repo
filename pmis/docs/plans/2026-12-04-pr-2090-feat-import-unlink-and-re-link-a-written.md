# PR 2090 plan: unlink and re-link a written name

Spec: docs/plans/specs/pr-2090-feat-import-unlink-and-re-link-a-written.md

1. Carry `is_active` through the Template mapping form (state, edit, save, reset).
2. Add the Unlink and Link again buttons, the note and the struck-through row; add the three strings in EN and AR.
3. Let the mock handler store `is_active`.
4. Extend `masterImport.test.tsx` with the unlink flow.
5. CI is the check. The EN and AR string sets must stay equal.

Rollback: revert the commit. Aliases already switched off stay switched off in the data; "Link again" on the previous screen, or an edit through `PUT /import-aliases`, switches them back on.
