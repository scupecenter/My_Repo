# Plan note for PR #1945: N-133: portfolio rollup on the ENG-19 RAG engine (stacked on #1944)

Extracted from the diff against `feat/rag-thresholds-engine`. It adds no scope. Spec note: `specs/pr-1945-n-133-portfolio-rollup-on-the-eng-19-rag.md`.

## Steps
1. Review the changed code listed in the spec note (20 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/rag-thresholds-engine`).

## Rollback
Revert the PR. The migration 2640_portfolio_rollup.sql, 4918_rag_engine.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
