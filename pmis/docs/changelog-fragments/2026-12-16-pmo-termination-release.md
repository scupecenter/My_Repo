# PMO termination releases funding, allocations and demand (9973)

Terminating a project now completes all four pipeline steps in one
transaction: active funding sources of the project's sites close with the
released (committed minus disbursed) amount recorded, every requested or
committed allocation is released, and every open demand of the project's
sites or linked to the project closes as withdrawn with its accepted funding
cleared. A termination left blocked by the old pipeline completes the same
way on re-run. Proven directly by `pmo-termination-release.test.ts` (before
and after state, with an untouched second project as control).
