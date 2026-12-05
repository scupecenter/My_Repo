# Plan: AH-71 G-B03 orphan check (migration 4174)

1. Branch `feat/ah71-link-orphan-check` off #3104's head (the enforce flip, 4163, is its base).
2. Migration 4174 + byte-identical `db/sql` mirror: `register_link_enforce_orphans()` (SECURITY DEFINER, owner pmis_definer, no app grant), counting per enforced link the rows `b_register_links` would refuse.
3. Test `test/ah71-link-orphan-check.test.ts`, run against a migrated local database.
4. Spec `docs/specs/ah71-g-b03-link-orphan-check.md`, this plan, a changelog fragment, a HANDOVER line. No CHANGELOG.md edit.
5. PR with base `feat/ah71a-link-validation` (stacked on #3104), ready (not a draft).

Migration number: 4174, verified free 2026-12-05 against live main (no 41xx folders), every open PR whose title or body mentions 4170-4177 (#2774 uses 4170, #2775 4171/4172, #2797 4173, #3103 4176/4178/4179 with "4174/4175/4177 stay unused" in its body), 4160-4163 (#3104), 4164-4167 (#2771), 4168 (#2772), 4169 (#2773).
