# Plan: Restack of #1547: conflict-free (base settings-ui/phase6-layout merged in)

Status: built and pushed as PR #2455; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1547`; base: `settings-ui/phase6-layout`.

## Steps as built
1. afe776cb2d Settings pages pinned into the menu Favourites (pin item 5)
2. c0bb0d84a4 Docs for pin item 5: HANDOVER line, README bullet, Arabic fragment
3. f9ffaa3978 SQL mirror names: renumber to match their migrations (665_capacity_plan:666_capacity_plan 759_expiry_radar_screen:760_expiry_radar_screen); content unchanged
4. 3af0827b00 Repair the source files the union merge left syntactically broken: re-merged from the true merge-base (both sides kept, parse-checked, no duplicate declarations)
5. 101fd30f67 Restore the files emptied by the last main-in (additive: the PR's content plus main's lines)
6. ffe45b5398 docs: spec note for #2455, from the PR's own code and commits (additive)
7. 8479b9c08d fix(web): drop unused Dialog import; widget switch value typed boolean

## Scope
- API files: 0; web files: 10; database files: 2; test files: 1; docs files: 4.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `settings-ui/phase6-layout`; this plan does not change it.
