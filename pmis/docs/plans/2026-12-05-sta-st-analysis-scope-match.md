# STA / ST analysis scope match (D37)

Status: built. Migration 5156 (mirror `db/sql/5156_an_analysis_scope_match.sql`, byte identical), contract 0.15.5156. Spec: `docs/specs/d37-sta-st-analysis-scope-match.md`.

1. Migration: widen both group CHECKs to AN, patch the writer, the reader and `team_scope_problem` in place, seed `ANALYSIS` inactive, give STA and ST the group AN when unset.
2. API: the PUT schema accepts AN (up to three groups).
3. Web: Settings > Team / scope match shows the AN column; mocks and the seed follow.
4. Tests, contract entry, Arabic changelog fragment, HANDOVER row.
Migration number checked against all open heads (free range 5060-5159): 5156 unused on 2026-12-05.
