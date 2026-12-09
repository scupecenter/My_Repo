# Deterministic matrix-simulate test

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

## The flake
`test/matrix-simulate.test.ts` built its fixture on the shared utility cells of region 7. Other suites rewrite those cells
(`reg-helpers.regCell` deletes (key, level, region) and re-inserts; `matrix.test.ts` rebuilds the seeded registers), and not all of them take the
advisory lock 770101 this file held. When one ran in parallel, the cell this test had inserted disappeared (the "writes nothing" count read
`m: 1 -> 0`) or its holder list changed. Two CI runs of #1230 failed on this.

## The fix
The test now uses a private register key (`zz_sim_probe`), inserted as a disabled-column fixture row in `register_definitions` and removed again in
`afterAll`. No other suite writes a key it does not know, so no lock is needed and every assertion is scoped to rows this file created. The contract
coverage is unchanged: refusal without admin.matrix, bad query, unknown register, L1/L2 answer, named holder, admin fallback, read-only.

## Not done
No change to the endpoint, to the shared utility fixtures of other suites, or to the lock protocol of the other matrix suites.

## Done (verified 2026-12-09)

- Test uses a private register key (zz_sim_probe) instead of shared cells: api/test/matrix-simulate.test.ts
- Fixture removed again in afterAll: matrix-simulate.test.ts
- Coverage of the seven refusal and answer cases unchanged: matrix-simulate.test.ts
