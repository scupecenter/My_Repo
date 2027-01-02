# N-029 Permit type column title

Status: built (migration 0848, contract 0.15.848, no code change in the API or the web screens).

## What
The Permits & HSE register showed two columns titled "Type": the permit type field and the record type of the register. Migration 0848 renames the permit type field to "Permit type" (Arabic for "Permit type") so every column title of the register is distinct.

## Rules
- Only a title still equal to the shipped one ("Type" / its Arabic equivalent) is changed. A title an admin already edited in the register columns settings is kept.
- The old titles stay accepted as import headers: they are added to `import_aliases` of the field, and the Master-import map files (`register-maps/index.csv`, `permits_hse.csv`) use the new title, so a file made before still uploads.
- No permission, rule or data change. Mirror: `db/sql/848_permit_type_label.sql`.

## Code and tests
`prisma/migrations/0848_permit_type_label`, `apps/web/src/mocks/registersData.ts` (mock title), test `apps/api/test/register-field-titles.test.ts`.
