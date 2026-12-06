# Demo and test data

Fictional data for demos, the walkthrough stack and manual testing. The shape comes from `db/seed-plan.md`. Never used in production: the script refuses when `NODE_ENV=production`, and the reference data (regions, roles, workflow, task definitions, SLA rules, holidays) already comes from the migrations, so a production database needs nothing from here.

    DEMO_SEED_SUPER_URL=postgresql://postgres@127.0.0.1:5433/pmis_walk node tools/demo-seed/seed.mjs --scale small   # 15 sites
    DEMO_SEED_SUPER_URL=... node tools/demo-seed/seed.mjs                                                           # 150 sites (the plan)
    node tools/demo-seed/seed.mjs --sites 40 --reference-only   # --reference-only loads nothing, it only says so

What a run creates (all `DEMO-` / `Demo` names, emails at the reserved domain `example.test`):
- 20 users (employee ids 1001..1020), one fictional TE vendor party.
- Sites with the plan's region split (30, 20, 18, 18, 28, 16, 20 of 150, same proportions at any smaller size), scenario mix 55 / 20 / 10 / 10 / 5 (new build, expansion, hot swap, cold swap, relocation), progress mix 15 / 60 / 10 / 12 / 3 percent (not started, in progress, on hold, completed, cancelled). Every task of workflow v1 per site with dates from its progress, baselines, document slots on open tasks. On expansion sites PRE-CW and CW are not applicable.
- Registers: risks (Identified, Mitigating, Materialized), issues (every 8th site; some are the realised issue of a risk through `risk_entity_id`), one weekly status update per region for last week and, when the optional site link (migration 4230) exists, one per site for ten sites.

How: `demo_seed.sql` defines `demo_seed(n)` and the script calls it in one transaction as the superuser, with triggers off (the calculation layer is not under test, as in `apps/api/test/dash-seed.sql`). It is deterministic (no random numbers, every value comes from the row number) and idempotent (a second run adds nothing: sites, users, risks, issues and updates are matched by natural key). The test `apps/api/test/demo-seed.test.ts` runs it in a rolled-back transaction.

Not seeded on purpose: real data, which enters only through the batch workflow (template, review, approval); suspension and resumption change requests for the on-hold sites, snags and meetings (listed in the plan, to add when their generators are wanted).
