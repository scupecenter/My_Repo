# Learned mappings from the review queue (DI-4): the pieces not on main

Spec note. The code, contract and strings of DI-4 are on main through PR #892 (migration 5061). This change ports the three pieces that were only in PR #2770 (restore of #952 DI-4).

## Covering spec
`docs/plans/specs/pr-892-feat-di4-learned-mappings-from-the-revie.md` covers the feature. This note covers the port.

## What the change adds
- Web test in `apps/web/src/pages/masterImport.test.tsx`: an alias with `source` `learned` shows the Learned chip (`tmap-alias-learned-<alias>`), a `manual` alias shows none.
- Changelog fragment `docs/changelog-fragments/2026-12-05-di4-learned-chip-test.md` (en and ar).
- This spec note.

## What it does not add
- No migration. Migration 4158 of PR #2770 is not ported; 5061 is the migration on main.
- No code, contract or string change.
