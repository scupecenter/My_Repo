# PR 2050 plan: U-21 parties picker, step 1

Spec: docs/plans/specs/pr-2050-feat-unify-u-21-parties-picker-step-1-dr.md

1. Add `PartiesController` and `PartiesService` and register them in `app.module.ts`.
2. Add the route to `contracts/openapi.yaml` (version 0.15.4033) and to `schema.d.ts`; add the route to the mock list in `realApi.ts` and to the sign-in test list in the same position.
3. Add `parties-picker.test.ts`.
4. CI is the check. The two lists in step 2 must stay equal in order.
5. Step 2 of U-21 (a web control that uses this endpoint) is a separate PR.

Rollback: revert the commit. Nothing is stored and no setting or permission changed, so there is nothing to clean up.
