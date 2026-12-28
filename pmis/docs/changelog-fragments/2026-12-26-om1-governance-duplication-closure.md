# O&M 1/8 — governance duplication closure (999990)

- One authority resolver behind steering_* (12340) + authority_matrix
  (12705): `steering_authority_resolve()` reads
  `governance.authority_matrix` in SQL; `steering_delegation_calc()`
  follows it when enabled (global steering limits stay the fallback while
  off), and PMO governance enforcement calls the same door instead of a
  second TypeScript-only calculation.
- Dual decision path on the one door `steering_route_decision()`: accept
  or reject, always with a stated reason; unknown outcomes and blank
  reasons are refused, never silently deferred. Over authority tolerance
  an approval must rise to the steering committee at decision time; a
  rejection with reason may still be recorded by PMO.
- Single owner: pmo14 owns `pmo14` and `governance_decision` in the
  single-owner registry; readiness/benefits are interfaces of that owner.
- No table dropped, created or renamed and no row deleted: the nine
  legacy committee/decision tables keep their data and doors behind
  steering_*; `steering_governance_closure_status()` proves existence,
  row counts and FORCE ROW LEVEL SECURITY live.
- Migration 999990 with byte-identical `db/sql` mirror; negative tests in
  `governance-duplication-closure-999990.test.ts`.
- FORCE RLS reaches later tables: `force_rls_sweep()` in 999990, re-run by `db/sql/app_grants.sql` on every deployment before the blanket grants; `rls_baseline_true_sweep()` drops baseline `USING (true)` read policies naming the application role/PUBLIC on the governance surface (definer door-owner policies stay), so no governance table stays directly readable.
- Web: Steering Committee screen carries the O&M governance activation switch (`om.governance`, OFF by default, reason required) and the one-door O&M decision form (PAC/FAC/DLP/retention/capex/award/waiver via `POST /steering-committee/om-proposals`).
