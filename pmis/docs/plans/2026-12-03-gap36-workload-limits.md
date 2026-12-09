# Plan: gap 36 workload limits

1. Migration 4132 and mirror: setting key, read and save functions, audit.
2. API: `workload-limits` module (controller, service, schema); `insights.service.ts` marks `over_open`, `over_late`, returns `limits`.
3. Contract: openapi paths and schemas, Versions 0.15.4132, regenerate `schema.d.ts`.
4. Web: settings card, Workload chips, EN and AR text, mocks.
5. Tests: API source test, web settings test, localSignIn list, phase4b.
6. Rollout: EXECUTE on two functions to pmis_app; default 0 changes nothing.
