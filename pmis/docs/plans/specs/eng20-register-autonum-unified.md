# ENG-20: register auto_number on the unified numbering core

Migration 2945 (mirror `db/sql/2945_register_autonum_unified.sql`), stacked on 2920 (PR #1932). Additive: no table, no column, no grant widened, nothing deleted.

Problem: ENG-20 gives one numbering service. The register auto_number column (0955: prefix, pad, yearly, start) did its own arithmetic and its own lock.

Change:
- `reg_autonum_next(register, code, opts)` keeps its signature, head (prefix, then year and `-` when yearly, from `current_date`), suffix rule (digits, 1 to 15) and result. Padding and start now come from `numbering_core`.
- The lock is the shared rule of the service: `pg_advisory_xact_lock(hashtext('numbering:' || 'reg:' || register || ':' || code))`. It was `'autonum:' || register || ':' || code`. All writers of a register column call this function, so serialisation is unchanged.
- The 0955 body is kept as `reg_autonum_next_legacy` (same owner, no `pmis_app` grant) so the test compares old and new.
- Works the same with the `numbering.module` switch on or off. The trigger, option checks and Settings screen of 0955 are untouched.

EXECUTE grants: `reg_autonum_next` and `reg_autonum_next_legacy` to `pmis_definer` only (as 0955).

Tests: `register-autonum-unified.test.ts` compares new and legacy over prefix, pad, yearly, start, gaps, truncation and non-numeric neighbours. Needs Postgres.
