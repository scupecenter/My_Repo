# Plan: Restack of #1395: conflict-free (base settings-ui/phase6-layout merged in)

Status: built and pushed as PR #2451; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1395`; base: `settings-ui/phase6-layout`.

## Steps as built
1. 3ef582fe5e Settings defaults: read-only reader of shipped values, dot and chip for mapped sections
2. 376415d632 Settings defaults: every section that saves a keyed setting mapped from its audit keys, the rest listed with the reason
3. ab265f3e29 Coverage doc: generic name for the order-warnings section in prose
4. d88a70234e localSignIn hybrid list: add GET /settings/defaults (carried from closed #1865)
5. a583b85ac5 Repair the source files the union merge left syntactically broken: re-merged from the true merge-base (both sides kept, parse-checked, no duplicate declarations)
6. 2493169445 HANDOVER: row for the restack/1395 repair (additive)
7. 39c3f15481 docs: spec note for #2451, from the PR's own code and commits (additive)
8. 79a8cf4cc5 fix(web): widget switch value is never undefined in FinanceHubSettings

## Scope
- API files: 4; web files: 8; database files: 1; test files: 3; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `settings-ui/phase6-layout`; this plan does not change it.
