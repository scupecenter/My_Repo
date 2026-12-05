# Plan: Restack of #1959: conflict-free (base build/gr-5-material-reconciliation merged in)

Status: built and pushed as PR #2489; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1959`; base: `build/gr-5-material-reconciliation`.

## Steps as built
1. 2caeb2894c B1: one contract baseline, BOQ wins (migration 3270), switch, item list source, spec, tests
2. 7c67bc5a03 B2: computed material reconciliation per site, per-site BOQ switch, logged override
3. 6cfdbbe288 B2: dashboard central warehouse progress reads the contract baseline (3301), spec stack and open items
4. d8f1e3ac94 B2: computed variance, retro and bulk entry, behaviour test with real movements (migration 3302); fix mat_recon_computed item columns
5. b2b695e60c Renumber 3302 to 4533 (needs the register of 4531) and follow the GR-5 renumber
6. 858935819e docs: HANDOVER row and Arabic changelog fragment (#1959)
7. 00b7d6c541 docs: HANDOVER row
8. ae18457ce4 fix(web): MatReconPanel imports RegisterRecord from api/types (type-only)
9. 3ac84fd8ca fix(mat-recon): rename mr- testid prefix to matrecon- (lint no-restricted-syntax took mr- for margin-right)

## Scope
- API files: 14; web files: 12; database files: 5; test files: 6; docs files: 5.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `build/gr-5-material-reconciliation`; this plan does not change it.
