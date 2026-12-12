# Arabic validation messages for data-entry forms

Status: built. Web only (en.json and ar.json), no migration, no contract change.

Audit: forms show a field error as `t('fieldError.<code>')` with the raw code as fallback. The API returns 99 distinct codes; 44 had texts. For Arabic users the rest
appeared as English snake_case codes. 58 field-level codes now have English and Arabic texts (password policy, permissions, exports, filters, registers lists,
status updates, media export, users, assignments input, files). Codes that are not field errors (import notes, per-row assignment results, maintenance, lock notices)
have their own screens and are left out.

Test: `i18n/fieldErrorParity.test.ts` (same codes in both files, Arabic text present); the existing missing-key and orphan tests stay green.
