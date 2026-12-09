# PR 2100 plan: weight of a milestone

Spec: docs/plans/specs/pr-2100-feat-weight-of-a-milestone-stored-and-sh.md

1. Migration 4383 and its mirror (kept byte-identical): columns, `admin_wf_milestone_weight`, the two in-place patches, ownership and grants.
2. Route, service method and request schema in the workflow editor; contract entry and `schema.d.ts`; mock handler and mock auth list.
3. Studio card, hook and strings in EN and AR.
4. Tests as listed in the spec.
5. CI is the check, including the mirror check and the RLS coverage job. If a patch anchor is missing on current main, the migration raises and the PR needs a re-anchor.

Rollback: revert the commit before the migration has run anywhere. After it has run, the added columns are harmless (defaults, not read by any calculation); drop them only in a new migration.
