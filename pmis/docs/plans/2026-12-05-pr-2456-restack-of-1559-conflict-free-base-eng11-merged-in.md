# Plan: Restack of #1559: conflict-free (base eng11 merged in)

Status: built and pushed as PR #2456; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1559`; base: `eng11`.

## Steps as built
1. b697fe67ee WIP item 28: roll the task graph up to stage edges and critical stages (lib + tests)
2. 9b91385118 feat(sites): stage graph rolled up from the task graph, critical stages on Timeline and Network (item 28 part 1)
3. 51ce64ad57 item 28 part 2: Gantt of the dismantle site (bar per record work start->end, RFD diamond, today line)
4. 0d59031e80 item 28: link a task bar to the register record it reads from
5. 10c3e3318e item 28: dashed suggested bar from the SLA days on the task Gantt (read only, never written)
6. 559b574b88 item 28: slack in working days (Fri/Sat weekend), like the SLA clocks
7. bdbf34d8a5 item 28: spec for dependency lines between register records (spec first, not built)
8. a341236121 item 28: HANDOVER, README and Arabic changelog for the Gantt/timeline unification part 1
9. 53c4fb8f86 i18n en/ar: remove keys the union merge doubled inside one object (same value kept, or the later value that already won at runtime); JSON data unchanged
10. dde36620cb Repair the source files the union merge left syntactically broken: re-merged from the true merge-base (both sides kept, parse-checked, no duplicate declarations)
11. b633841932 fix(site-gantt): drop duplicate m declaration, restore whatIf import

## Scope
- API files: 0; web files: 8; database files: 0; test files: 4; docs files: 4.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `eng11`; this plan does not change it.
