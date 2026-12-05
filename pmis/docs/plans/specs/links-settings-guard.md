# Links and Settings CI guard

Rule (Ahmed, 2026-11-29): every register is fully linked to related registers and entities, and every list, option and config is editable in Settings. This guard keeps that true after the open PRs merge.

What it checks (API test, reads the migrated database):
1. `no_links`: an enabled, active register with no `register_links` row as source or target.
2. `inline_options`: an active `list` field whose options are typed in the field (an array) with no list catalogue.
3. `untyped_ref`: an active, not derived `text` field whose code ends in `_id` or `_no` and is not a declared link field.
4. `orphan_list`: an active list catalogue that no register field uses.

Ratchet: `apps/api/test/fixtures/links-settings-baseline.json` holds the offenders known when the guard was added. A new offender fails; a baseline entry that no longer offends also fails (remove it). Every new register therefore ships with its links and lists in the same PR. Fixing a baseline item is a PR that deletes its line.

No behaviour change, no migration, no permission change. Reuses the register_links catalogue and the list catalogue as they are.
