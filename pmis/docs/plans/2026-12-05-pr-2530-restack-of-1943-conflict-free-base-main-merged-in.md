# Plan: Restack of #1943: conflict-free (base main merged in)

Status: built and pushed as PR #2530; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1943`; base: `main`.

## Steps as built
1. 20972a3a87 ENG-24: unified notifications - read-only audit and engine interface (spec)
2. e583a893f9 ENG-24 (3030): notifications.module switch and the shared engine
3. dae333bc8c ENG-24 W2+W3 (3031, 3032): producers delegate to the shared engine
4. ab66e21d01 ENG-24 W4a (3033): VALUES-insert doors route through the engine
5. 71b704457a ENG-24 W4b (3034): mail_mark, notification policy, contractor alerts via engine
6. a0c75f084c ENG-24 W4c (3035): data-reset, structure proposals, policy/escalation ticks, fanout
7. 1dc333c772 ENG-24 W5: module switch API + Settings UI + contract + tests + docs
8. cc405275a5 ENG-24: spec build notes for W4/W5
9. db3550c5cf fix(eng24): doors patch picks the overload that holds the body; notifications-module mock types
10. 40d58a017a fix(eng24): escalation tick replacement ends the subselect without the stray terminator
11. 12eeceb9cf test(eng24): hybrid list carries the notifications-module pair
12. 204b2f4a7c fix(eng24): rename the sla_escalation_notify loop record (r collides with the inner sla_rules alias; record "r" is not assigned yet)
13. 8d782b413b Migration 3032_eng24_producers_sched: keep the fuller version (all guards and gates); db/sql mirror identical

## Scope
- API files: 8; web files: 9; database files: 6; test files: 3; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
