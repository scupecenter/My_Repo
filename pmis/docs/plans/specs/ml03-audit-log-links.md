# ML-03: Audit Log entity and site cells are links

Source: deep review area 5, row ML-03. Web only, read-only. No API, migration, grant or permission change.

## Behaviour
In the Audit Log table and in the row drawer:
- Site cell: `/sites/<site_id>` (a site row falls back to its own entity id).
- Entity cell: register record `/registers/<key>?record=<entity_id>` (the key is read from the row's before/after snapshot), task `/sites/<site_id>?task=<id>`, snag `?snag=`, document `?doc=`, site `/sites/<id>`.
- A row that does not name enough (a setting, an export, a record without a register key in its snapshot) stays plain text: no guessed or dead link. A click on a link does not open the drawer. The target page keeps its own access rules.

## Plan
1. `lib/auditLinks.ts` (pure, tested). 2. `MaybeLink` in `AuditLog.tsx` for table and drawer. 3. Tests: `lib/auditLinks.test.ts`, `logs.test.tsx`.
