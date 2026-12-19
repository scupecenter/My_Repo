# Plan: FT-36 and FT-44 web screens

1. openapi paths and schemas for the lane doors; `npm run gen:api`.
2. `api/collaboration.ts` hooks (If-Match on canvas save).
3. Mock handlers with the API rules; route parity entries in `mocks/realApi.ts` and `pages/localSignIn.test.tsx`.
4. `Collaboration` page (mind maps, video comments) and route.
5. Settings > Screens > Collaboration section, where-used entry, i18n EN and AR.
6. Spec, HANDOVER row, changelog fragment.
7. Targeted eslint and vitest. No local tsc and no PostgreSQL replay. Rollout: merge after the lane PR; the switches decide what people see.
