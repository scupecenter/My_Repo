# Plan: DAY1-13 confirmation before delete/cancel (2026-12-03)

1. Migration 4072: ui.features section `confirm_delete` (master + six areas + countdown_seconds), seed and validate patched in place; mirror byte-identical.
2. Contract 0.15.4072: `UiConfirmDelete`, `UiFeatures` and `UiFeaturesPatch` gain `confirm_delete`; history line; gen:api.
3. Web core: ConfirmDialog + useConfirm; seed; the Confirmations card in Settings > Screens > Interface; EN + AR.
4. Convert every one-click delete/cancel found by the audit and the second sweep (15 call sites, 12 files); keep the audited doors and RESET.
5. Tests: dialog and hook units; a gate assertion in every converted screen that had a test of the flow (dialog appears, the item stays, OK runs it). i18n suites.
6. Docs: spec `docs/specs/day1-13-confirm-delete.md`, customer doc `docs/customer/confirm-delete.md`, Arabic changelog fragment, HANDOVER row.
7. DRAFT PR, non-force; final-review merges.
