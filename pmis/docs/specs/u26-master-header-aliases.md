# U-26: master_header_aliases into entity_aliases

Source: unification proposal U-26 (unification-opportunities-2026-12-02).

## Spec
- The renamed headers of the legacy Master import become rows of `entity_aliases` with `kind = 'master_header'`. One alias table, one normaliser (`alias_norm`), one door (`GET /import-aliases?kind=master_header`).
- A master header names a Master column by letter, so `entity_aliases` gets `target_key` (the letter). `target_id` may be empty for this kind only; a check keeps the two shapes apart (`entity_aliases_target_shape`).
- `alias` is `alias_norm(header)`. `label` keeps the header as written and `mi_stage_open` still compares it exactly. The check stays exact: only a header listed for the same column is accepted, anything else is refused as before.
- The 1 existing row (CL, "IP Router") is copied with the same text, state and note.
- `master_header_aliases` stays for history and is no longer read (comment says so). It is dropped in a later migration once a release has run on the new source.

## Plan
1. Migration 4030 (mirror `db/sql/4030_master_header_aliases_unified.sql`): kind check, `target_key`, nullable `target_id`, shape check, backfill (a renamed header listed for two columns is refused by name, never dropped), `mi_stage_open` patched in place from `pg_get_functiondef()` so only its two alias lookups move to `entity_aliases` and the 5000-row cap 9611 removed stays removed.
2. API: `GET /import-aliases` accepts `kind=master_header` (read only, `can_edit` is false for this kind). Saving stays by migration or System Admin SQL as in 0070; `PUT` still refuses the kind.
3. Contract 0.15.4030, `schema.d.ts` regenerated, prisma model updated.
4. Test: `master-import.test.ts` checks the copied row and the listing.

## Not changed
No new table, role, permission, setting key or grant. Who may write an alias is unchanged. Nothing is deleted.
