# 2026-12-03 DAY1-44: goals target fully automatic

- [x] Migration 1637_goals_auto_target + byte-identical prisma mirror: redefine `goals_progress()` (derived target, `target_source`, `no_sites`)
      and `admin_save_goals()` (empty target allowed); no new table, grant or permission.
- [x] Contract 0.15.1637: `GoalInput.target` nullable, `GoalProgress` gains `derived_target` and `target_source`, `percent` nullable, status
      `no_sites`; `schema.d.ts` edited by hand (no gen:api).
- [x] API: zod body schema lets the target stay empty; DB test `apps/api/test/goals.test.ts` covers derived-in-force, override-on manual and
      an empty target (runs in CI; no local PostgreSQL).
- [x] Web: GoalsSettings target field optional with placeholder and hover hint; GoalsPanel shows the target with its source hint and the new
      status; EN and AR strings; the demo mock derives a fixed figure and honours the target policy switch.
- [x] Docs: this plan, the spec, the Arabic changelog fragment, the HANDOVER row, the relations-map line.
