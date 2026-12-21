## P-27: migration number and name collision check (no migration)

### إضافة
- `tools/checks/check-migration-collisions.mjs`: before a merge, compares the migration folders of a change with the base and reports a number taken twice, an edited applied migration and the same migration under two numbers. Report and exit code only.
- `docs/ops/migration-collisions.md`: the rule and the list of known duplicate migrations (MIG-COLLISIONS).

### Rollout
- Applies to: tools and docs only. No migration, contract, grant, permission or CI workflow change.
