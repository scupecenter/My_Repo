# Spec: Dismantle approved Excel template

Status: the template exists. TPL-DISMANTLE is seeded for the dismantle register (migration 0037, renamed from TPL-DIS by 0156) and issued by `GET /templates/:id/download` like every register template. The plan line "not built" was stale. This change adds a CI test and corrects the line. No code path or permission changes.
Test: `apps/api/test/templates-dismantle.test.ts` (needs Postgres, runs in CI).
Not determined: whether the owner's approved layout differs from the generated one.
